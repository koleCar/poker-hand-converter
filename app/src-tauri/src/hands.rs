//! The Hands screen (docs/RAIL-PLAN.md R2.7a): thin commands over
//! `rail_store::hand_list` (the queries, filters and counts are the
//! store's).
//!
//! - `hands_page(filter, after?, limit)`: a page of the list, newest first,
//!   with a keyset cursor for the next one;
//! - `hands_facets(filter)`: the counts beside the filter chips, the tags in
//!   use and how many hands have a note;
//! - `hands_by_key(keys)`, `hands_find(query)`: list rows of given hands,
//!   and "go to hand" by the room's id (the command palette);
//! - `hand_phf(handKey)`: a hand's PHF (JSON text) for the replayer;
//! - `hand_annotations`, `hand_set_note`, `hand_add_tag`,
//!   `hand_remove_tag`: a hand's note and tags;
//! - `hands_marks`, `hands_mark`: the tags of several hands and one tag put on
//!   or taken off them all (a hand list's "Mark" menu);
//! - `saved_filters`, `save_filter`, `delete_saved_filter`: a screen's
//!   saved filters (the filter as the window wrote it, JSON): the Hands
//!   screen's, or (R2.7b) the Reports screen's, which share the filter row.
//!
//! Notes, tags and saved filters sync two ways with the account (web parity
//! S1, `rail_store::marks_sync`): each write wakes the sync worker, which
//! sends it at once.
//!
//! All async: they run off the main thread, so a slow query never blocks
//! the window.

use rail_store::hand_list::{self, FacetCount, HandCursor, HandFilter, HandRow, StakeFacet};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime, State};

use crate::commands::StoreState;

/// The screens with saved filters; the first is the default.
const SCREENS: [&str; 2] = ["hands", "reports"];

/// The screen a saved-filter command is about (`None`: the Hands screen).
fn screen(name: Option<&str>) -> Result<&'static str, String> {
    match name {
        None => Ok(SCREENS[0]),
        Some(name) => SCREENS
            .into_iter()
            .find(|screen| *screen == name)
            .ok_or_else(|| format!("no saved filters for the screen \"{name}\"")),
    }
}

fn open(store: &StoreState) -> Result<&rail_store::Store, String> {
    store
        .store
        .as_ref()
        .ok_or_else(|| "the store is not open".to_owned())
}

fn text(error: rail_store::Error) -> String {
    error.to_string()
}

/// (S1) A note, tag or saved filter was written: the sync worker sends it
/// now.
fn marks_written<R: Runtime>(app: &AppHandle<R>) {
    if let Some(sync) = app.try_state::<crate::sync::SyncState>() {
        sync.wake();
    }
}

/// A room's name in `sites.json` for a site id as hands carry it (the
/// entry of that id, else the first one its parser reads), else the id.
pub fn site_name(site: &str) -> String {
    let id = site.trim().to_lowercase();
    crate::folders::sites()
        .ok()
        .and_then(|config| {
            config.site(&id).or_else(|| {
                config
                    .sites
                    .iter()
                    .find(|entry| entry.parser.as_deref() == Some(id.as_str()))
            })
        })
        .map_or_else(|| site.trim().to_owned(), |entry| entry.name.clone())
}

/// `HandFilter` from the window: every group "any" when absent.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FilterDto {
    sites: Vec<String>,
    formats: Vec<String>,
    variants: Vec<String>,
    limits: Vec<String>,
    sizes: Vec<String>,
    stakes: Vec<String>,
    positions: Vec<String>,
    pot_types: Vec<String>,
    results: Vec<String>,
    stacks: Vec<String>,
    /// The effective stack's chips (docs/ANALYTICS.md Step 11).
    eff_stacks: Vec<String>,
    all_in: Option<bool>,
    has_note: Option<bool>,
    tags: Vec<String>,
    /// ISO instants: from (inclusive), to (exclusive).
    from: Option<String>,
    to: Option<String>,
    /// Hands this opponent was dealt into (R2.7c).
    player: Option<PlayerRefDto>,
    /// This opponent's own hands, every filter applied to their seat
    /// (2026-12-15, the Players screen's "Hands").
    subject: Option<PlayerRefDto>,
    /// The searches (`hand_list::HandFilter`'s).
    hero_hand_classes: Vec<String>,
    hero_cards: Vec<String>,
    board: Vec<String>,
    board_ranks: Vec<String>,
    player_name: Option<String>,
    showdown: Option<bool>,
    /// The order (`hand_list::SORTS`); absent, the newest first.
    sort: Option<String>,
    /// `"money"`: the pot's and the result's orders in money (`hand_list::MONEY_SORTS`).
    sort_unit: Option<String>,
    /// The filter builder's groups (`hand_list::HandFilter`'s, V1).
    acts: Vec<Vec<String>>,
    flop_suits: Vec<String>,
    flop_pairing: Vec<String>,
    flop_high: Vec<String>,
    flop_connect: Vec<String>,
    players: Vec<String>,
    conditions: Vec<String>,
    weekdays: Vec<u8>,
    day_parts: Vec<String>,
    utc_offset_minutes: i32,
    last_hands: Option<u32>,
    hero_stack_min: Option<f64>,
    hero_stack_max: Option<f64>,
    net_min: Option<f64>,
    net_max: Option<f64>,
    /// The pot: from, to, in big blinds or (`potUnit` `"money"`) the table's currency.
    pot_min: Option<f64>,
    pot_max: Option<f64>,
    pot_unit: Option<String>,
    grades: Vec<String>,
    ev_loss_min: Option<f64>,
    known_cards: Option<bool>,
    open_min: Option<f64>,
    open_max: Option<f64>,
    flop_sizes: Vec<String>,
    turn_sizes: Vec<String>,
    river_sizes: Vec<String>,
    flop_made: Vec<String>,
    turn_made: Vec<String>,
    river_made: Vec<String>,
    kickers: Vec<String>,
    flop_draws: Vec<String>,
    turn_draws: Vec<String>,
    vs_positions: Vec<String>,
    position_flop: Vec<String>,
    players_flop: Vec<String>,
    vs_types: Vec<String>,
    vs_vpip_min: Option<f64>,
    vs_vpip_max: Option<f64>,
    buy_in_min: Option<f64>,
    buy_in_max: Option<f64>,
    bounty: Option<bool>,
    levels: Vec<String>,
    /// The hero's bet on the flop, turn, river: from, to, percent of the pot.
    flop_pct_min: Option<f64>,
    flop_pct_max: Option<f64>,
    turn_pct_min: Option<f64>,
    turn_pct_max: Option<f64>,
    river_pct_min: Option<f64>,
    river_pct_max: Option<f64>,
    /// Caught bluffing on these streets: the hero, an opponent.
    hero_bluffs: Vec<String>,
    vs_bluffs: Vec<String>,
}

/// `PlayerRef`: an opponent's room (site key) and name.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerRefDto {
    site: String,
    player: String,
}

impl From<FilterDto> for HandFilter {
    fn from(dto: FilterDto) -> Self {
        Self {
            sites: dto.sites,
            formats: dto.formats,
            variants: dto.variants,
            limits: dto.limits,
            sizes: dto.sizes,
            stakes: dto.stakes,
            positions: dto.positions,
            pot_types: dto.pot_types,
            results: dto.results,
            stacks: dto.stacks,
            eff_stacks: dto.eff_stacks,
            all_in: dto.all_in,
            has_note: dto.has_note,
            tags: hand_list::tag_set(&dto.tags),
            from: dto.from.filter(|from| !from.is_empty()),
            to: dto.to.filter(|to| !to.is_empty()),
            player: dto
                .player
                .filter(|player| !player.player.is_empty())
                .map(|player| hand_list::PlayerRef {
                    site: player.site,
                    player: player.player,
                }),
            subject: dto
                .subject
                .filter(|subject| !subject.player.is_empty())
                .map(|subject| hand_list::PlayerRef {
                    site: subject.site,
                    player: subject.player,
                }),
            hero_classes: dto.hero_hand_classes,
            hero_cards: dto.hero_cards,
            board: dto.board,
            board_ranks: dto.board_ranks,
            player_name: dto.player_name.filter(|name| !name.trim().is_empty()),
            showdown: dto.showdown,
            sort: dto.sort.filter(|sort| sort != "newest"),
            sort_in_money: dto.sort_unit.as_deref() == Some("money"),
            acts: dto.acts,
            flop_suits: dto.flop_suits,
            flop_pairing: dto.flop_pairing,
            flop_high: dto.flop_high,
            flop_connect: dto.flop_connect,
            players: dto.players,
            conditions: dto.conditions,
            weekdays: dto.weekdays,
            day_parts: dto.day_parts,
            utc_offset_minutes: dto.utc_offset_minutes,
            last_hands: dto.last_hands,
            hero_stack_min: dto.hero_stack_min,
            hero_stack_max: dto.hero_stack_max,
            net_min: dto.net_min,
            net_max: dto.net_max,
            pot_min: dto.pot_min,
            pot_max: dto.pot_max,
            pot_in_money: dto.pot_unit.as_deref() == Some("money"),
            grades: dto.grades,
            ev_loss_min: dto.ev_loss_min,
            known_cards: dto.known_cards,
            open_min: dto.open_min,
            open_max: dto.open_max,
            bet_sizes: [dto.flop_sizes, dto.turn_sizes, dto.river_sizes],
            made: [dto.flop_made, dto.turn_made, dto.river_made],
            bet_pct: [
                (dto.flop_pct_min, dto.flop_pct_max),
                (dto.turn_pct_min, dto.turn_pct_max),
                (dto.river_pct_min, dto.river_pct_max),
            ],
            bluffs: [dto.hero_bluffs, dto.vs_bluffs],
            kickers: dto.kickers,
            draws: [dto.flop_draws, dto.turn_draws],
            vs_positions: dto.vs_positions,
            position_flop: dto.position_flop,
            players_flop: dto.players_flop,
            vs_types: dto.vs_types,
            vs_vpip_min: dto.vs_vpip_min,
            vs_vpip_max: dto.vs_vpip_max,
            buy_in_min: dto.buy_in_min,
            buy_in_max: dto.buy_in_max,
            bounty: dto.bounty,
            levels: dto.levels,
        }
    }
}

/// The report's filter: the Hands screen's whole filter (2026-11-16, the
/// owner: one filter across the app). The groups the rollups sum by are
/// read from them; any other group makes the report read the list's hands
/// one by one (`ReportFilter::of_hands`).
impl From<FilterDto> for rail_store::ReportFilter {
    fn from(dto: FilterDto) -> Self {
        // The app's graphs (Live, Reports) are the money: a bomb pot's
        // result is drawn with the rest. The statistics leave it out.
        Self::of_hands(HandFilter::from(dto), true)
    }
}

/// `HandCursor`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CursorDto {
    played_at: String,
    hand_key: String,
    /// Another order than the newest first: the rows read so far.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    offset: Option<u32>,
}

impl From<HandCursor> for CursorDto {
    fn from(cursor: HandCursor) -> Self {
        Self {
            played_at: cursor.played_at,
            hand_key: cursor.hand_key,
            offset: cursor.offset,
        }
    }
}

/// `HandRow`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HandRowDto {
    hand_key: String,
    site: String,
    /// The room's name (`sites.json`).
    site_name: String,
    site_hand_id: String,
    played_at: Option<String>,
    game_format: String,
    variant: String,
    limit_type: String,
    currency: String,
    currency_symbol: String,
    minor_units: i64,
    small_blind: i64,
    big_blind: i64,
    ante: i64,
    max_seats: i64,
    table_name: Option<String>,
    hero_position: Option<String>,
    hero_cards: Vec<String>,
    board: Vec<String>,
    hero_net: Option<i64>,
    hero_net_bb_milli: Option<i64>,
    all_in: bool,
    ev_net: Option<i64>,
    ev_net_bb_milli: Option<i64>,
    ev_pending: bool,
    pot_type: String,
    total_pot: i64,
    showdown: bool,
    has_note: bool,
    tags: Vec<String>,
}

impl From<HandRow> for HandRowDto {
    fn from(row: HandRow) -> Self {
        Self {
            hand_key: row.hand_key,
            site_name: site_name(&row.site),
            site: row.site,
            site_hand_id: row.site_hand_id,
            played_at: row.played_at,
            game_format: row.game_format,
            variant: row.variant,
            limit_type: row.limit_type,
            currency: row.currency,
            currency_symbol: row.currency_symbol,
            minor_units: row.minor_units,
            small_blind: row.small_blind,
            big_blind: row.big_blind,
            ante: row.ante,
            max_seats: row.max_seats,
            table_name: row.table_name,
            hero_position: row.hero_position,
            hero_cards: row.hero_cards,
            board: row.board,
            hero_net: row.hero_net,
            hero_net_bb_milli: row.hero_net_bb_milli,
            all_in: row.all_in,
            ev_net: row.ev_net,
            ev_net_bb_milli: row.ev_net_bb_milli,
            ev_pending: row.ev_pending,
            pot_type: row.pot_type,
            total_pot: row.total_pot,
            showdown: row.showdown,
            has_note: row.has_note,
            tags: row.tags,
        }
    }
}

/// A page of the list.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HandPageDto {
    rows: Vec<HandRowDto>,
    next: Option<CursorDto>,
}

/// A chip's value and count.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CountDto {
    value: String,
    count: u64,
}

impl From<FacetCount> for CountDto {
    fn from(facet: FacetCount) -> Self {
        Self {
            value: facet.value,
            count: facet.count,
        }
    }
}

/// A room's chip, with its name.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SiteCountDto {
    value: String,
    count: u64,
    name: String,
}

/// A stake's chip.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StakeDto {
    value: String,
    count: u64,
    currency: Option<String>,
    currency_symbol: Option<String>,
    minor_units: Option<i64>,
    small_blind: Option<i64>,
    big_blind: Option<i64>,
}

impl From<StakeFacet> for StakeDto {
    fn from(facet: StakeFacet) -> Self {
        Self {
            value: facet.value,
            count: facet.count,
            currency: facet.currency,
            currency_symbol: facet.currency_symbol,
            minor_units: facet.minor_units,
            small_blind: facet.small_blind,
            big_blind: facet.big_blind,
        }
    }
}

/// The counts beside the chips (`HandFacets`), the tags in use and the
/// hands with a note.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FacetsDto {
    total: u64,
    sites: Vec<SiteCountDto>,
    formats: Vec<CountDto>,
    variants: Vec<CountDto>,
    limits: Vec<CountDto>,
    sizes: Vec<CountDto>,
    stakes: Vec<StakeDto>,
    positions: Vec<CountDto>,
    pot_types: Vec<CountDto>,
    results: Vec<CountDto>,
    stacks: Vec<CountDto>,
    all_in: Vec<CountDto>,
    tags: Vec<CountDto>,
    noted: u64,
}

fn counts(list: Vec<FacetCount>) -> Vec<CountDto> {
    list.into_iter().map(CountDto::from).collect()
}

/// A hand's note and tags.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnnotationsDto {
    note: Option<String>,
    tags: Vec<String>,
}

/// A saved filter.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedFilterDto {
    id: i64,
    name: String,
    /// The filter as the window saved it (JSON).
    filter: String,
}

/// A filter on an opponent's own hands reads their rows (`subject_list`):
/// written here on the writer when missing or stale (well under a second
/// for thousands of hands), and only checked on a reader otherwise.
pub(crate) fn prepare_subject(
    store: &rail_store::Store,
    filter: &HandFilter,
) -> Result<(), String> {
    let Some(subject) = &filter.subject else {
        return Ok(());
    };
    if store
        .reader()
        .subject_current(&subject.site, &subject.player)
        .map_err(text)?
    {
        return Ok(());
    }
    let (site, player) = (subject.site.clone(), subject.player.clone());
    store
        .writer()
        .and_then(|writer| {
            writer.write(move |tx| {
                rail_store::subject::ensure(tx, &site, &player, rail_store::time::now_ms())
            })
        })
        .map_err(text)?;
    Ok(())
}

#[tauri::command]
pub async fn hands_page(
    store: State<'_, StoreState>,
    filter: FilterDto,
    after: Option<CursorDto>,
    limit: u32,
) -> Result<HandPageDto, String> {
    let after = after.map(|cursor| HandCursor {
        played_at: cursor.played_at,
        hand_key: cursor.hand_key,
        offset: cursor.offset,
    });
    let store = open(&store)?;
    let filter: HandFilter = filter.into();
    prepare_subject(store, &filter)?;
    let page = store
        .reader()
        .hand_page(&filter, after.as_ref(), limit)
        .map_err(text)?;
    Ok(HandPageDto {
        rows: page.rows.into_iter().map(HandRowDto::from).collect(),
        next: page.next.map(CursorDto::from),
    })
}

#[tauri::command]
pub async fn hands_facets(
    store: State<'_, StoreState>,
    filter: FilterDto,
) -> Result<FacetsDto, String> {
    let store = open(&store)?;
    let filter: HandFilter = filter.into();
    prepare_subject(store, &filter)?;
    let reader = store.reader();
    let facets = reader.hand_facets(&filter).map_err(text)?;
    Ok(FacetsDto {
        total: facets.total,
        sites: facets
            .sites
            .into_iter()
            .map(|facet| SiteCountDto {
                name: site_name(&facet.value),
                value: facet.value,
                count: facet.count,
            })
            .collect(),
        formats: counts(facets.formats),
        variants: counts(facets.variants),
        limits: counts(facets.limits),
        sizes: counts(facets.sizes),
        stakes: facets.stakes.into_iter().map(StakeDto::from).collect(),
        positions: counts(facets.positions),
        pot_types: counts(facets.pot_types),
        results: counts(facets.results),
        stacks: counts(facets.stacks),
        all_in: counts(facets.all_in),
        tags: counts(reader.hand_tags().map_err(text)?),
        noted: reader.noted_hands().map_err(text)?,
    })
}

/// The list rows of these hands, newest first (a hand opened by its key).
#[tauri::command]
pub async fn hands_by_key(
    store: State<'_, StoreState>,
    keys: Vec<String>,
) -> Result<Vec<HandRowDto>, String> {
    Ok(open(&store)?
        .reader()
        .hand_rows(&keys)
        .map_err(text)?
        .into_iter()
        .map(HandRowDto::from)
        .collect())
}

/// "Go to hand": hands whose room id starts with `query` (or whose key it
/// is), at most `limit`.
#[tauri::command]
pub async fn hands_find(
    store: State<'_, StoreState>,
    query: String,
    limit: u32,
) -> Result<Vec<HandRowDto>, String> {
    Ok(open(&store)?
        .reader()
        .find_hands(&query, limit)
        .map_err(text)?
        .into_iter()
        .map(HandRowDto::from)
        .collect())
}

/// A hand's canonical PHF as JSON text (the window parses it); `None` when
/// the store has no such hand.
#[tauri::command]
pub async fn hand_phf(
    store: State<'_, StoreState>,
    hand_key: String,
) -> Result<Option<String>, String> {
    open(&store)?.reader().hand_phf(&hand_key).map_err(text)
}

#[tauri::command]
pub async fn hand_annotations(
    store: State<'_, StoreState>,
    hand_key: String,
) -> Result<AnnotationsDto, String> {
    let annotations = open(&store)?
        .reader()
        .hand_annotations(&hand_key)
        .map_err(text)?;
    Ok(AnnotationsDto {
        note: annotations.note,
        tags: annotations.tags,
    })
}

/// Set a hand's note (an empty note removes it).
#[tauri::command]
pub async fn hand_set_note<R: Runtime>(
    app: AppHandle<R>,
    store: State<'_, StoreState>,
    hand_key: String,
    note: String,
) -> Result<AnnotationsDto, String> {
    let store = open(&store)?;
    let key = hand_key.clone();
    store
        .writer()
        .and_then(|writer| {
            writer.write(move |tx| hand_list::set_note(tx, &key, &note, rail_store::time::now_ms()))
        })
        .map_err(text)?;
    marks_written(&app);
    annotations(store, &hand_key)
}

#[tauri::command]
pub async fn hand_add_tag<R: Runtime>(
    app: AppHandle<R>,
    store: State<'_, StoreState>,
    hand_key: String,
    tag: String,
) -> Result<AnnotationsDto, String> {
    let store = open(&store)?;
    let key = hand_key.clone();
    store
        .writer()
        .and_then(|writer| {
            writer.write(move |tx| hand_list::add_tag(tx, &key, &tag, rail_store::time::now_ms()))
        })
        .map_err(text)?;
    marks_written(&app);
    annotations(store, &hand_key)
}

#[tauri::command]
pub async fn hand_remove_tag<R: Runtime>(
    app: AppHandle<R>,
    store: State<'_, StoreState>,
    hand_key: String,
    tag: String,
) -> Result<AnnotationsDto, String> {
    let store = open(&store)?;
    let key = hand_key.clone();
    store
        .writer()
        .and_then(|writer| writer.write(move |tx| hand_list::remove_tag(tx, &key, &tag)))
        .map_err(text)?;
    marks_written(&app);
    annotations(store, &hand_key)
}

/// The most hands one mark command takes.
const MARK_MAX_HANDS: usize = 10_000;

/// A hand list's "Mark" menu: the tags in use and the chosen hands' own.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HandMarksDto {
    /// Every tag in use, the most used first.
    known: Vec<String>,
    hands: Vec<HandTagsDto>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HandTagsDto {
    hand_key: String,
    tags: Vec<String>,
}

/// A hand after a mark: its note and tags, for its row and the replayer.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HandMarkedDto {
    hand_key: String,
    annotations: AnnotationsDto,
}

fn mark_keys(hand_keys: &[String]) -> Result<(), String> {
    if hand_keys.len() > MARK_MAX_HANDS {
        return Err(format!(
            "at most {MARK_MAX_HANDS} hands can be marked at once"
        ));
    }
    Ok(())
}

/// The tags in use and the tags of `hand_keys` (the "Mark" menu of a hand list).
#[tauri::command]
pub async fn hands_marks(
    store: State<'_, StoreState>,
    hand_keys: Vec<String>,
) -> Result<HandMarksDto, String> {
    mark_keys(&hand_keys)?;
    let reader = open(&store)?.reader();
    let mut known = reader.hand_tags().map_err(text)?;
    known.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.value.cmp(&b.value)));
    let mut hands = Vec::with_capacity(hand_keys.len());
    for hand_key in hand_keys {
        let tags = reader.hand_annotations(&hand_key).map_err(text)?.tags;
        hands.push(HandTagsDto { hand_key, tags });
    }
    Ok(HandMarksDto {
        known: known.into_iter().map(|tag| tag.value).collect(),
        hands,
    })
}

/// Put `tag` on every hand of `hand_keys` (`on`) or take it off, in one
/// transaction. Returns each hand's note and tags after it.
#[tauri::command]
pub async fn hands_mark<R: Runtime>(
    app: AppHandle<R>,
    store: State<'_, StoreState>,
    hand_keys: Vec<String>,
    tag: String,
    on: bool,
) -> Result<Vec<HandMarkedDto>, String> {
    mark_keys(&hand_keys)?;
    let store = open(&store)?;
    let keys = hand_keys.clone();
    store
        .writer()
        .and_then(|writer| {
            writer.write(move |tx| {
                let now = rail_store::time::now_ms();
                for key in &keys {
                    if on {
                        hand_list::add_tag(tx, key, &tag, now)?;
                    } else {
                        hand_list::remove_tag(tx, key, &tag)?;
                    }
                }
                Ok(())
            })
        })
        .map_err(text)?;
    marks_written(&app);
    hand_keys
        .into_iter()
        .map(|hand_key| {
            let annotations = annotations(store, &hand_key)?;
            Ok(HandMarkedDto {
                hand_key,
                annotations,
            })
        })
        .collect()
}

fn annotations(store: &rail_store::Store, hand_key: &str) -> Result<AnnotationsDto, String> {
    let annotations = store.reader().hand_annotations(hand_key).map_err(text)?;
    Ok(AnnotationsDto {
        note: annotations.note,
        tags: annotations.tags,
    })
}

fn saved(store: &rail_store::Store, screen: &str) -> Result<Vec<SavedFilterDto>, String> {
    Ok(store
        .reader()
        .saved_filters(screen)
        .map_err(text)?
        .into_iter()
        .map(|saved| SavedFilterDto {
            id: saved.id,
            name: saved.name,
            filter: saved.filter,
        })
        .collect())
}

/// A screen's saved filters (`screen`: `hands`, the default, or `reports`).
#[tauri::command]
pub async fn saved_filters(
    store: State<'_, StoreState>,
    screen: Option<String>,
) -> Result<Vec<SavedFilterDto>, String> {
    saved(open(&store)?, self::screen(screen.as_deref())?)
}

/// Save the filter under `name` (replacing one of that name) for `screen`;
/// returns that screen's saved filters.
#[tauri::command]
pub async fn save_filter<R: Runtime>(
    app: AppHandle<R>,
    store: State<'_, StoreState>,
    name: String,
    filter: String,
    screen: Option<String>,
) -> Result<Vec<SavedFilterDto>, String> {
    let screen = self::screen(screen.as_deref())?;
    // The window's JSON, checked to be a filter before it is kept.
    serde_json::from_str::<FilterDto>(&filter).map_err(|error| error.to_string())?;
    let store = open(&store)?;
    store
        .writer()
        .and_then(|writer| {
            writer.write(move |tx| {
                hand_list::save_filter(tx, screen, &name, &filter, rail_store::time::now_ms())
            })
        })
        .map_err(text)?;
    marks_written(&app);
    saved(store, screen)
}

/// Delete a saved filter; returns `screen`'s saved filters.
#[tauri::command]
pub async fn delete_saved_filter<R: Runtime>(
    app: AppHandle<R>,
    store: State<'_, StoreState>,
    id: i64,
    screen: Option<String>,
) -> Result<Vec<SavedFilterDto>, String> {
    let screen = self::screen(screen.as_deref())?;
    let store = open(&store)?;
    store
        .writer()
        .and_then(|writer| writer.write(move |tx| hand_list::delete_saved_filter(tx, id)))
        .map_err(text)?;
    marks_written(&app);
    saved(store, screen)
}

#[cfg(test)]
mod tests {
    use super::FilterDto;
    use rail_store::HandFilter;

    /// The window's filter JSON: camelCase, every group optional; tags
    /// normalised, empty dates dropped.
    /// Rooms by their `sites.json` name; an unknown id is shown as is.
    #[test]
    fn saved_filter_screens() {
        assert_eq!(super::screen(None), Ok("hands"));
        assert_eq!(super::screen(Some("reports")), Ok("reports"));
        assert!(super::screen(Some("players")).is_err());
    }

    #[test]
    fn site_names() {
        assert_eq!(super::site_name("pokerstars"), "PokerStars");
        assert_eq!(super::site_name(" GGPoker "), "GGPoker");
        assert_eq!(super::site_name("no-such-room"), "no-such-room");
    }

    #[test]
    fn a_filter_from_the_window() {
        let dto: FilterDto = serde_json::from_str(
            r#"{"positions":["BTN"],"potTypes":["3bet"],"allIn":true,
                "tags":[" bluff ","bluff",""],"from":"","to":"2026-01-01T00:00:00.000Z"}"#,
        )
        .expect("filter");
        let filter: HandFilter = dto.into();
        assert_eq!(filter.positions, ["BTN"]);
        assert_eq!(filter.pot_types, ["3bet"]);
        assert_eq!(filter.all_in, Some(true));
        assert_eq!(filter.tags, ["bluff"]);
        assert_eq!(filter.from, None);
        assert_eq!(filter.to.as_deref(), Some("2026-01-01T00:00:00.000Z"));
        assert_eq!(filter.player, None);
        let with: HandFilter = serde_json::from_str::<FilterDto>(
            r#"{"player":{"site":"pokerstars","player":"made-up name"}}"#,
        )
        .expect("player")
        .into();
        assert_eq!(
            with.player,
            Some(rail_store::PlayerRef {
                site: "pokerstars".to_owned(),
                player: "made-up name".to_owned(),
            })
        );
        let empty: HandFilter = serde_json::from_str::<FilterDto>("{}")
            .expect("empty")
            .into();
        assert_eq!(empty, HandFilter::default());
        assert!(serde_json::from_str::<FilterDto>(r#"{"positions":"BTN"}"#).is_err());
    }
}
