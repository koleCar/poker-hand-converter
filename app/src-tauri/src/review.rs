//! The analysis screens' readers (docs/RAIL-PLAN.md R5.4): the session
//! review (R5.1), the own charts' comparison (R5.3b) and the top three leaks
//! (R5.2) over the local store (`rail_store::review`, `rail_store::leaks`).
//! Thin: the queries are the store's, the screens are the shared package's
//! (`packages/ui/review`, `packages/ui/charts`) and the app's own top leaks
//! card, with the app's sources (`src/lib/reviewSource.ts`,
//! `src/lib/chartsSource.ts`, `src/lib/leaksSource.ts`).

use rail_store::review::{CompareQuery, HandsReviewQuery, ReviewQuery};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::State;

use crate::commands::StoreState;
use crate::hands::FilterDto;

fn open(store: &StoreState) -> Result<&rail_store::Store, String> {
    store
        .store
        .as_ref()
        .ok_or_else(|| "the store is not open".to_owned())
}

fn text(error: rail_store::Error) -> String {
    error.to_string()
}

/// One session's review (`SessionReview`'s shape, the hands' stakes label
/// left to the window).
#[tauri::command]
pub async fn session_review(
    store: State<'_, StoreState>,
    version: String,
    at: Option<String>,
    gap_minutes: i64,
    limit: usize,
    kind: Option<String>,
) -> Result<Value, String> {
    open(&store)?
        .reader()
        .session_review(&ReviewQuery {
            at,
            gap_minutes,
            limit,
            version,
            now_ms: rail_store::time::now_ms(),
            kind,
        })
        .map_err(text)
}

/// The review of every hand the Hands screen's filter matches (#425; the
/// same shape), only the hands the analysis has been through when
/// `analysed_only`.
#[tauri::command]
pub async fn hands_review(
    store: State<'_, StoreState>,
    version: String,
    filter: FilterDto,
    analysed_only: bool,
    limit: usize,
) -> Result<Value, String> {
    let store = open(&store)?;
    let filter: rail_store::hand_list::HandFilter = filter.into();
    // An opponent's own hands: the hero's decisions in them.
    crate::hands::prepare_subject(store, &filter)?;
    store
        .reader()
        .hands_review(&HandsReviewQuery {
            filter,
            analysed_only,
            limit,
            version,
        })
        .map_err(text)
}

/// A session of the picker.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionItemDto {
    started_at: String,
    ended_at: String,
    hands: i64,
    tables: i64,
    net_bb_milli: Option<i64>,
}

/// The sessions whose last hand is at or after `since` (ISO; null: all),
/// newest first; of one kind of game (`cash`, `tournament`) when `kind` is given.
#[tauri::command]
pub async fn review_sessions(
    store: State<'_, StoreState>,
    gap_minutes: i64,
    since: Option<String>,
    limit: usize,
    kind: Option<String>,
) -> Result<Vec<SessionItemDto>, String> {
    Ok(open(&store)?
        .reader()
        .review_sessions(
            gap_minutes,
            since.as_deref(),
            limit.clamp(1, 500),
            kind.as_deref(),
        )
        .map_err(text)?
        .into_iter()
        .map(|s| SessionItemDto {
            started_at: s.started_at,
            ended_at: s.ended_at,
            hands: s.hands,
            tables: s.tables,
            net_bb_milli: s.net_bb_milli,
        })
        .collect())
}

/// A session's preflop decision on the shipped tree.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreflopDto {
    hand_id: String,
    ord: i64,
    action_index: i64,
    played_at: String,
    key: String,
    cls: i64,
    action: String,
    scenario: String,
    position: Option<String>,
    game_format: String,
    table_size: i64,
    depth_band_bb: Option<i64>,
    ev_loss_bb: Option<f64>,
}

#[tauri::command]
pub async fn session_preflop(
    store: State<'_, StoreState>,
    version: String,
    started_at: String,
    ended_at: String,
) -> Result<Vec<PreflopDto>, String> {
    Ok(open(&store)?
        .reader()
        .session_preflop(&version, &started_at, &ended_at)
        .map_err(text)?
        .into_iter()
        .map(|d| PreflopDto {
            hand_id: d.hand_key,
            ord: d.ord,
            action_index: d.action_index,
            played_at: d.played_at,
            key: d.key,
            cls: d.cls,
            action: d.action,
            scenario: d.scenario,
            position: d.position,
            game_format: d.game_format,
            table_size: d.table_size,
            depth_band_bb: (d.depth_band >= 0).then_some(d.depth_band),
            ev_loss_bb: d.ev_loss_bb,
        })
        .collect())
}

/// The review's rows of these hands.
#[tauri::command]
pub async fn review_hands(
    store: State<'_, StoreState>,
    version: String,
    keys: Vec<String>,
) -> Result<Value, String> {
    open(&store)?
        .reader()
        .review_hands(&keys, &version)
        .map_err(text)
}

/// What the window asks the comparison.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompareDto {
    period: String,
    game_format: String,
    table_size: i64,
    stack_min_bb: i64,
    stack_max_bb: i64,
}

fn compare(version: String, query: CompareDto) -> Result<CompareQuery, String> {
    if !matches!(query.period.as_str(), "30d" | "90d" | "365d" | "all")
        || !matches!(query.game_format.as_str(), "cash" | "tournament")
        || !matches!(query.table_size, 2 | 6 | 9)
        || query.stack_min_bb < 0
        || query.stack_max_bb > 1000
        || query.stack_min_bb > query.stack_max_bb
    {
        return Err("bad comparison".to_owned());
    }
    Ok(CompareQuery {
        version,
        period: query.period,
        game_format: query.game_format,
        table_size: query.table_size,
        min_bb: query.stack_min_bb,
        max_bb: query.stack_max_bb,
    })
}

/// `PlayedData` (cells as objects).
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayedDto {
    from: Option<String>,
    to: Option<String>,
    cells: Vec<CellDto>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CellDto {
    key: String,
    cls: i64,
    action: String,
    decisions: i64,
    ev_loss_bb: f64,
}

#[tauri::command]
pub async fn chart_played(
    store: State<'_, StoreState>,
    version: String,
    query: CompareDto,
) -> Result<PlayedDto, String> {
    let played = open(&store)?
        .reader()
        .chart_played(&compare(version, query)?)
        .map_err(text)?;
    Ok(PlayedDto {
        from: played.from,
        to: played.to,
        cells: played
            .cells
            .into_iter()
            .map(|c| CellDto {
                key: c.key,
                cls: c.cls,
                action: c.action,
                decisions: c.decisions,
                ev_loss_bb: c.ev_loss_bb,
            })
            .collect(),
    })
}

/// A hand behind a compared cell (the stakes label left to the window).
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExampleDto {
    hand_id: String,
    action_index: i64,
    played_at: String,
    hero_cards: Vec<String>,
    site: String,
    currency: String,
    currency_symbol: String,
    minor_units: i64,
    small_blind: i64,
    big_blind: i64,
    ev_loss_bb: Option<f64>,
}

#[tauri::command]
pub async fn chart_examples(
    store: State<'_, StoreState>,
    version: String,
    query: CompareDto,
    key: String,
    cls: i64,
    action: String,
    limit: usize,
) -> Result<Vec<ExampleDto>, String> {
    Ok(open(&store)?
        .reader()
        .chart_examples(&compare(version, query)?, &key, cls, &action, limit)
        .map_err(text)?
        .into_iter()
        .map(|e| ExampleDto {
            hand_id: e.hand_key,
            action_index: e.action_index,
            played_at: e.played_at,
            hero_cards: e.hero_cards,
            site: e.site,
            currency: e.currency,
            currency_symbol: e.currency_symbol,
            minor_units: e.minor_units,
            small_blind: e.small_blind,
            big_blind: e.big_blind,
            ev_loss_bb: e.ev_loss_bb,
        })
        .collect())
}

/* ------------------------------------------------------ the top leaks - */

/// The top three's filters as the window sends them.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LeakFiltersDto {
    game_format: Option<String>,
    /// One kind of game: `cash` or `tournament` (every tournament format).
    game_kind: Option<String>,
    position: Option<String>,
    pot_type: Option<String>,
    /// `hu`, `mw` or `bomb` (analysis/45); none: every pot.
    pot_kind: Option<String>,
}

impl From<LeakFiltersDto> for rail_store::leaks::LeakFilters {
    fn from(dto: LeakFiltersDto) -> Self {
        let keep = |v: Option<String>| v.filter(|v| !v.trim().is_empty());
        Self {
            game_format: keep(dto.game_format),
            game_kind: keep(dto.game_kind),
            position: keep(dto.position).map(|p| p.trim().to_uppercase()),
            pot_type: keep(dto.pot_type),
            pot_kind: keep(dto.pot_kind),
        }
    }
}

/// One spot's sums (`analysis_leaks`' row, sums as summed).
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpotSumsDto {
    key: String,
    set: Option<String>,
    /// A postflop spot in a 3-bet (`3bp`) or 4-bet+ (`4bp`) pot; absent otherwise.
    #[serde(skip_serializing_if = "Option::is_none")]
    pot: Option<String>,
    decisions: i64,
    non_perfect: i64,
    mistakes: i64,
    ev_loss_bb: f64,
    ev_loss_pot: f64,
    score_sum: f64,
    score_sq: f64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LeakSampleDto {
    hands: i64,
    graded: i64,
    rows: Vec<SpotSumsDto>,
}

impl From<rail_store::leaks::LeakSample> for LeakSampleDto {
    fn from(sample: rail_store::leaks::LeakSample) -> Self {
        Self {
            hands: sample.hands,
            graded: sample.graded,
            rows: sample
                .rows
                .into_iter()
                .map(|r| SpotSumsDto {
                    key: r.key,
                    set: r.set,
                    pot: r.pot,
                    decisions: r.decisions,
                    non_perfect: r.non_perfect,
                    mistakes: r.mistakes,
                    ev_loss_bb: r.ev_loss_bb,
                    ev_loss_pot: r.ev_loss_pot,
                    score_sum: r.score_sum,
                    score_sq: r.score_sq,
                })
                .collect(),
        }
    }
}

/// UTC days, inclusive.
#[derive(Debug, Serialize, Deserialize)]
pub struct DaysDto {
    from: String,
    to: String,
}

/// `analysis_top_leaks`' answer.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TopLeaksDto {
    last: Option<String>,
    current: Option<DaysDto>,
    prior: Option<DaysDto>,
    sample: LeakSampleDto,
    now: LeakSampleDto,
    was: LeakSampleDto,
}

/// The top three's samples: the period (`30d`, `all`), the last 30 days of
/// play and the 30 before.
#[tauri::command]
pub async fn top_leaks(
    store: State<'_, StoreState>,
    version: String,
    filters: LeakFiltersDto,
    period: String,
) -> Result<TopLeaksDto, String> {
    let top = open(&store)?
        .reader()
        .top_leaks(&version, &filters.into(), &period)
        .map_err(text)?;
    let days = |w: Option<(String, String)>| w.map(|(from, to)| DaysDto { from, to });
    Ok(TopLeaksDto {
        last: top.last,
        current: days(top.current),
        prior: days(top.prior),
        sample: top.sample.into(),
        now: top.now.into(),
        was: top.was.into(),
    })
}

/// A decision behind a leak (the stakes label left to the window).
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LeakExampleDto {
    hand_id: String,
    ord: i64,
    action_index: i64,
    played_at: Option<String>,
    site: String,
    currency: String,
    currency_symbol: String,
    minor_units: i64,
    small_blind: i64,
    big_blind: i64,
    hero_cards: Vec<String>,
    hand_class: Option<String>,
    spot_key: String,
    grade: String,
    ev_loss_bb: f64,
    ev_loss_pot: f64,
}

/// The costliest decisions behind one leak (its finest spot keys), on its
/// table and pot (`hu` / `9max` / `other`, `3bp` / `4bp` / `other`; none:
/// every one), as the web's `analysis_leak_examples` reads a leak.
#[tauri::command]
#[allow(clippy::too_many_arguments)] // a command's arguments are its IPC payload
pub async fn leak_examples(
    store: State<'_, StoreState>,
    version: String,
    filters: LeakFiltersDto,
    days: Option<DaysDto>,
    keys: Vec<String>,
    table: Option<String>,
    pot: Option<String>,
    limit: usize,
) -> Result<Vec<LeakExampleDto>, String> {
    Ok(open(&store)?
        .reader()
        .leak_examples(
            &version,
            &filters.into(),
            days.as_ref().map(|d| (d.from.as_str(), d.to.as_str())),
            &keys,
            &rail_store::leaks::LeakScope { table, pot },
            limit,
        )
        .map_err(text)?
        .into_iter()
        .map(|e| LeakExampleDto {
            hand_id: e.hand_key,
            ord: e.ord,
            action_index: e.action_index,
            played_at: (!e.played_at.is_empty()).then_some(e.played_at),
            site: e.site,
            currency: e.currency,
            currency_symbol: e.currency_symbol,
            minor_units: e.minor_units,
            small_blind: e.small_blind,
            big_blind: e.big_blind,
            hero_cards: e.hero_cards,
            hand_class: e.hand_class,
            spot_key: e.spot_key,
            grade: e.grade,
            ev_loss_bb: e.ev_loss_bb,
            ev_loss_pot: e.ev_loss_pot,
        })
        .collect())
}

/// The multiway hands' sums (analysis/45: the Analysis screen's Multiway tab).
#[tauri::command]
pub async fn multiway_summary(
    store: State<'_, StoreState>,
    version: String,
) -> Result<rail_store::pot_kinds::MultiwaySummary, String> {
    open(&store)?
        .reader()
        .multiway_summary(&version)
        .map_err(text)
}

/// The costliest graded decisions of one pot kind (`mw` or `bomb`).
#[tauri::command]
pub async fn pot_kind_decisions(
    store: State<'_, StoreState>,
    version: String,
    kind: String,
    limit: usize,
) -> Result<Vec<rail_store::pot_kinds::PotKindDecision>, String> {
    open(&store)?
        .reader()
        .pot_kind_decisions(&version, &kind, limit)
        .map_err(text)
}

/// Every stored bomb pot's PHF, for the window's Bomb pots tab to sum.
#[tauri::command]
pub async fn bomb_pot_phfs(store: State<'_, StoreState>) -> Result<Vec<String>, String> {
    open(&store)?.reader().bomb_pot_phfs().map_err(text)
}
