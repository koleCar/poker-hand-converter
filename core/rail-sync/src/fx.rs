//! The European Central Bank's daily reference rates (`rail_store::fx`):
//! one request to its data API per currency, CSV back.
//!
//! `https://data-api.ecb.europa.eu/service/data/EXR/D.<CODE>.EUR.SP00.A`
//! with `format=csvdata&detail=dataonly&startPeriod=<day>` answers one row
//! per TARGET business day: `...,TIME_PERIOD,OBS_VALUE` (units of the
//! currency per 1 EUR). Public, no key; only the currency code and a date
//! leave the computer.

use std::time::Duration;

use rail_store::fx::Rate;

/// The ECB's data API.
pub const ECB_API: &str = "https://data-api.ecb.europa.eu/service/data/EXR/";

const TIMEOUT: Duration = Duration::from_secs(60);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// Decades of one currency are ~0.5 MB.
const MAX_BYTES: usize = 8 << 20;

/// The ECB's rates of `currency` from `start` (`YYYY-MM-DD`) on.
pub async fn fetch(currency: &str, start: &str) -> Result<Vec<Rate>, String> {
    if currency.len() != 3 || !currency.bytes().all(|b| b.is_ascii_uppercase()) {
        return Err(format!("{currency}: not a currency code"));
    }
    // As in `auth::gotrue`: reqwest without a default crypto provider.
    let _ = rustls::crypto::ring::default_provider().install_default();
    let http = reqwest::Client::builder()
        .timeout(TIMEOUT)
        .connect_timeout(CONNECT_TIMEOUT)
        .user_agent(concat!("Rail/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|error| format!("http client: {error}"))?;
    let url = format!(
        "{ECB_API}D.{currency}.EUR.SP00.A?format=csvdata&detail=dataonly&startPeriod={start}"
    );
    let response = http
        .get(&url)
        .header(reqwest::header::ACCEPT, "text/csv")
        .send()
        .await
        .map_err(|error| format!("{currency}: {error}"))?;
    let status = response.status();
    // No observations since `start` (a weekend): 404 with no body.
    if status == reqwest::StatusCode::NOT_FOUND {
        return Ok(Vec::new());
    }
    if !status.is_success() {
        return Err(format!("{currency}: HTTP {}", status.as_u16()));
    }
    let body = response
        .bytes()
        .await
        .map_err(|error| format!("{currency}: {error}"))?;
    if body.len() > MAX_BYTES {
        return Err(format!("{currency}: answer too large"));
    }
    let text = std::str::from_utf8(&body).map_err(|_| format!("{currency}: not text"))?;
    parse_csv(text)
}

/// The rows of an ECB `csvdata` answer; a row whose rate is missing (a
/// holiday) is skipped.
pub fn parse_csv(text: &str) -> Result<Vec<Rate>, String> {
    let mut lines = text.lines();
    let header: Vec<&str> = lines
        .next()
        .ok_or("empty answer")?
        .split(',')
        .map(str::trim)
        .collect();
    let column = |name: &str| {
        header
            .iter()
            .position(|h| *h == name)
            .ok_or_else(|| format!("no {name} column"))
    };
    let (currency, day, value) = (
        column("CURRENCY")?,
        column("TIME_PERIOD")?,
        column("OBS_VALUE")?,
    );
    let mut out = Vec::new();
    for line in lines {
        let cells: Vec<&str> = line.split(',').map(str::trim).collect();
        let (Some(code), Some(day), Some(value)) =
            (cells.get(currency), cells.get(day), cells.get(value))
        else {
            continue;
        };
        let Some(per_eur_micro) = rail_store::fx::parse_micro(value) else {
            continue;
        };
        if day.len() == 10 && per_eur_micro > 0 {
            out.push(Rate {
                currency: (*code).to_owned(),
                day: (*day).to_owned(),
                per_eur_micro,
            });
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::parse_csv;

    #[test]
    fn reads_the_ecbs_csv() {
        let text = "KEY,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE\n\
            EXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2026-11-20,1.099\n\
            EXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2026-11-23,\n\
            EXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2026-11-24,1.0975\n";
        let rates = parse_csv(text).expect("parse");
        assert_eq!(rates.len(), 2);
        assert_eq!(rates[0].currency, "USD");
        assert_eq!(rates[0].day, "2026-11-20");
        assert_eq!(rates[1].per_eur_micro, 1_097_500);
        assert!(parse_csv("").is_err());
    }
}
