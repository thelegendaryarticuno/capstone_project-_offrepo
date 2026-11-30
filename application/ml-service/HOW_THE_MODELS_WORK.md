# How the three SPRPA models work

Input → `.joblib` file → function → output, with real numbers for each model.
All values below were produced by the models in `models/` on the requests in `samples/` (RELIANCE.NS, prices from Yahoo Finance).

## 1. Try it yourself (no authorization header)

Start the ML service in **open mode** (local machine only):

```powershell
.\application\ml-service\run-open.ps1
```

| Open this | What you see |
|---|---|
| http://127.0.0.1:8000/docs | Every endpoint, with a "Try it out" button |
| http://127.0.0.1:8000/demo/volatility | The volatility response shown below |
| http://127.0.0.1:8000/demo/anomalies | The anomaly response shown below |
| http://127.0.0.1:8000/demo/sentiment | The sentiment response shown below |
| http://127.0.0.1:8000/demo/volatility/input | The exact request that produced it (same for the other two) |
| http://127.0.0.1:8000/health | Which models are loaded |

To send the request yourself (run from `application/ml-service`; change the name for the other models):

```powershell
Invoke-RestMethod -Method Post http://127.0.0.1:8000/ml/volatility -ContentType application/json -InFile samples/volatility.json | ConvertTo-Json -Depth 6
```

You get the same numbers every time. Only `run_timestamp` changes.

> **Open mode** is switched on by the environment variable `ML_OPEN_API=1`, which only `run-open.ps1` sets.
> Without it (normal start, Docker, Jenkins) the `/ml/*` endpoints require the `X-Internal-Key` header and `/demo/*` does not exist.

## 2. The common path

```
HTTP request (JSON)
  -> FastAPI checks it against a schema        (main.py: VolIn / AnomalyIn / SentimentIn)
  -> Python builds the model's input numbers    (features, or tokens)
  -> the object loaded from the .joblib file    (.predict / .score_samples / forward pass)
  -> Python turns raw numbers into the response (rounding, labels, severity)
HTTP response (JSON)
```

A `.joblib` file is a saved Python object. Here each one is a **dictionary** holding the trained model plus its settings.
All three are loaded **once, at startup** (`load_models()` in `main.py`), not on each request:

```python
LOADED[model_id] = joblib.load("models/<name>.joblib")
```

In the full app the browser never calls this service. The Express backend fetches prices or headlines, builds the same JSON, adds the internal key and calls these endpoints.

---

## 3. Model 1: 10-day volatility forecast

**Question it answers:** how much will this stock swing over the next 10 trading days (annualised, in percent)?

### 3.1 Request: `POST /ml/volatility`

| Field | Meaning |
|---|---|
| `symbol` | Echoed back. The model does not use it |
| `bars` | Daily price and volume rows, oldest first. At least 67 are needed |
| `market` | NIFTY 50 closes for the same dates |
| `history_days` | How many past forecasts to return for the chart (default 120) |

```json
{
  "symbol": "RELIANCE.NS",
  "bars": [
    {
      "date": "2026-07-21",
      "open": 1321.0,
      "high": 1326.9,
      "low": 1302.7,
      "close": 1303.7,
      "prev_close": 1323.1,
      "volume": 12753410.0
    },
    {
      "date": "2026-07-22",
      "open": 1302.0,
      "high": 1304.6,
      "low": 1280.7,
      "close": 1288.6,
      "prev_close": 1303.7,
      "volume": 10840383.0
    },
    "... 87 more ...",
    {
      "date": "2026-11-30",
      "open": 1389.0,
      "high": 1389.0,
      "low": 1373.7,
      "close": 1385.0,
      "prev_close": 1382.6,
      "volume": 3627722.0
    }
  ],
  "market": [
    {
      "date": "2026-07-21",
      "close": 24187.7
    },
    {
      "date": "2026-07-22",
      "close": 23996.25
    },
    "... 87 more ...",
    {
      "date": "2026-11-30",
      "close": 25877.25
    }
  ],
  "history_days": 24
}
```

### 3.2 What is inside `volatility_model.joblib`

| Key | Value |
|---|---|
| `model` | `HistGradientBoostingRegressor` (scikit-learn): 300 trees, depth 3, learning rate 0.03, loss `absolute_error`, at least 200 rows per leaf |
| `features` | The 8 input names, in order |
| `horizon_days` | 10 |
| `training_rows` | 88,089 |
| `data_cutoff` | 2026-11-23 |

### 3.3 Step 1: bars become 8 features (`vol_features`)

The model never sees raw prices. For every day with 66 days of history before it, these are computed.
90 bars give 24 usable days, so the input matrix is **24 rows × 8 columns**.
The last row (2026-11-30):

| # | Feature | Meaning | Formula | Value |
|---|---|---|---|---|
| 1 | `range_vol_1` | High-low (Parkinson) volatility of the last day | √( ln(high/low)² / (4·ln 2) ) × √252 × 100 | **10.5597** |
| 2 | `range_vol_5` | Same, averaged over 5 days | √( mean of 5 Parkinson values ) × √252 × 100 | **23.3648** |
| 3 | `range_vol_22` | Same, over 22 days | √( mean of 22 Parkinson values ) × √252 × 100 | **24.7209** |
| 4 | `close_vol_22` | Close-to-close volatility, 22 days | std(22 daily log returns) × √252 × 100 | **40.611** |
| 5 | `close_vol_66` | Close-to-close volatility, 66 days | std(66 daily log returns) × √252 × 100 | **29.7211** |
| 6 | `market_vol_5` | NIFTY 50 volatility, 5 days | std(5 NIFTY log returns) × √252 × 100 | **23.5258** |
| 7 | `volume_ratio` | Today's volume against normal | volume / mean(previous 20) = 3,627,722 / 21,425,246 | **0.1693** |
| 8 | `last_return` | Today's price change, percent | (close / previous close − 1) × 100 = (1385.00 / 1382.60 − 1) × 100 | **0.1736** |

### 3.4 Step 2: the model call

```python
pred = bundle["model"].predict(pandas.DataFrame(X, columns=bundle["features"]))
```

Inside, the forecast starts at a constant learned in training (**22.65**) and each of the 300 small decision trees adds a correction
based on the 8 features. The result for the last row is **23.03** (percent).

### 3.5 Step 3: building the response

- `forecast_pct`: the prediction for the newest day.
- `baseline.value_pct`: just `close_vol_22`, for comparison.
- `history[].predicted`: predictions for earlier days.
- `history[].realized`: what actually happened, `std(next 10 log returns) × √252 × 100`. It is `null` when 10 later days don't exist yet.
- `evaluation.value`: root mean squared error between the two, over the 14 days that have both.

```json
{
  "symbol": "RELIANCE.NS",
  "model": "HistGradientBoosting",
  "model_version": "2026-11-26",
  "dummy": false,
  "run_timestamp": "2026-11-30T06:49:09+00:00",
  "horizon_days": 10,
  "forecast_date": "2026-11-30",
  "data_cutoff": "2026-11-23",
  "history_window": {
    "start": "2026-07-21",
    "end": "2026-11-30",
    "observations": 90
  },
  "units": "annualised volatility over the next 10 trading days, percent",
  "forecast_pct": 23.03,
  "baseline": {
    "name": "22-day realized volatility (annualised)",
    "value_pct": 40.611
  },
  "features": {
    "range_vol_1": 10.5597,
    "range_vol_5": 23.3648,
    "range_vol_22": 24.7209,
    "close_vol_22": 40.611,
    "close_vol_66": 29.7211,
    "market_vol_5": 23.5258,
    "volume_ratio": 0.1693,
    "last_return": 0.1736
  },
  "history": [
    {
      "date": "2026-10-26",
      "predicted": 21.61,
      "realized": 58.74
    },
    {
      "date": "2026-10-27",
      "predicted": 20.56,
      "realized": 58.21
    },
    "... 20 more ...",
    {
      "date": "2026-11-27",
      "predicted": 24.64,
      "realized": null
    },
    {
      "date": "2026-11-30",
      "predicted": 23.03,
      "realized": null
    }
  ],
  "evaluation": {
    "metric": "RMSE vs realized 10-day volatility (this stock, shown window)",
    "value": 22.7,
    "n": 14
  }
}
```

**Read the chart with care:** 20 of these 24 history dates are on or before the training data cutoff (2026-11-23),
so the model may have seen them in training. `evaluation` is not an independent accuracy test; the tested figures are in `models/MODEL_CARDS.md`.
If the newest bar is a trading day still in progress, its volume and range are incomplete and shift the forecast.

---

## 4. Model 2: unusual-day detection

**Question it answers:** which days behaved unlike this stock's normal days?

### 4.1 Request: `POST /ml/anomalies`

| Field | Meaning |
|---|---|
| `symbol` | **Used**: picks that stock's own model |
| `bars` | Daily rows with `prev_close` and `volume`, oldest first |
| `volume_window` | Days used to judge "normal" volume (default 20) |

```json
{
  "symbol": "RELIANCE.NS",
  "bars": [
    {
      "date": "2026-04-08",
      "open": 1349.0,
      "high": 1350.6,
      "low": 1326.2,
      "close": 1347.8,
      "prev_close": 1304.6,
      "volume": 21817543.0
    },
    {
      "date": "2026-04-09",
      "open": 1346.0,
      "high": 1350.0,
      "low": 1326.3,
      "close": 1330.0,
      "prev_close": 1347.8,
      "volume": 20725390.0
    },
    "... 157 more ...",
    {
      "date": "2026-11-30",
      "open": 1389.0,
      "high": 1389.0,
      "low": 1373.7,
      "close": 1385.0,
      "prev_close": 1382.6,
      "volume": 3627722.0
    }
  ],
  "volume_window": 20
}
```

### 4.2 What is inside `anomaly_model.joblib`

| Key | Value |
|---|---|
| `models` | A dictionary of **100 separate `IsolationForest` models**, one per NSE stock ("RELIANCE", "ACC", ...) |
| `features` | `daily_return`, `volume_zscore` |
| Each forest | 300 trees, contamination 0.02 (expects 2% of days to be unusual) |
| `data_cutoff` | 2026-11-23 |

A stock without its own model returns `422 NO_MODEL_FOR_SYMBOL`.

### 4.3 Step 1: two numbers per day (`features`)

```
daily_return  = close / prev_close - 1
volume_zscore = (volume - mean of previous 20 volumes) / standard deviation of those 20
```

The first 20 days only serve as history: 160 bars give **140 scored days**. At least 60 are required.

Worked example, 2026-11-02:

```
daily_return  = 1300.00 / 1164.90 - 1 = 0.11598   (+11.60%)
volume_zscore = (88,121,121 - 15,103,497) / 3,999,982 = 18.254
```

### 4.4 Step 2: the model call

```python
model  = bundle["models"]["RELIANCE"]
scores = model.score_samples(X)   # lower = more unusual
flags  = model.predict(X)         # -1 = anomaly, 1 = normal
```

An Isolation Forest splits the data at random. A strange day gets separated from the rest in very few splits, which gives it a low score.
A day is flagged when its score is below the stock's threshold, **-0.6443**.

| Day | daily_return | volume_zscore | score | Result |
|---|---|---|---|---|
| 2026-11-02 | 0.11598 | 18.254 | -0.8280 | below threshold → **anomaly** |
| 2026-11-30 | 0.00174 | -1.041 | -0.3840 | above threshold → normal |

### 4.5 Step 3: building the response

Only flagged days are returned, most unusual first. `severity` is the day's rank among flagged days (top third High, middle Medium, rest Low); it is not a probability.
`intraday_range_pct` and `opening_gap_pct` are shown for context and are **not** model inputs.
The contamination level is fixed inside the trained model; sending a different one has no effect.

```json
{
  "symbol": "RELIANCE.NS",
  "model": "IsolationForest",
  "model_version": "2026-11-26",
  "dummy": false,
  "run_timestamp": "2026-11-30T06:49:09+00:00",
  "contamination": 0.02,
  "features": [
    "Daily_Return",
    "Volume_ZScore"
  ],
  "volume_window": 20,
  "score_definition": "score_samples: lower = more unusual; not a probability",
  "observations": 140,
  "anomalies": [
    {
      "symbol": "RELIANCE.NS",
      "anomaly_date": "2026-11-02",
      "is_anomaly": true,
      "anomaly_score": -0.828,
      "daily_return_pct": 11.598,
      "volume_zscore": 18.254,
      "intraday_range_pct": 7.365,
      "opening_gap_pct": 5.425,
      "turnover": null,
      "severity": "High"
    },
    {
      "symbol": "RELIANCE.NS",
      "anomaly_date": "2026-08-31",
      "is_anomaly": true,
      "anomaly_score": -0.651,
      "daily_return_pct": -0.777,
      "volume_zscore": 5.14,
      "intraday_range_pct": 2.067,
      "opening_gap_pct": -0.645,
      "turnover": null,
      "severity": "Medium"
    }
  ]
}
```

---

## 5. Model 3: news sentiment

**Question it answers:** is the recent news about this stock positive or negative?

### 5.1 Request: `POST /ml/sentiment`

| Field | Meaning |
|---|---|
| `symbol` | Echoed back. The model does not use it |
| `headlines` | Up to 50 items of `headline` (English text) and `date` |

```json
{
  "symbol": "RELIANCE.NS",
  "headlines": [
    {
      "headline": "Reliance quarterly profit rises on strong retail growth",
      "date": "2026-11-20"
    },
    {
      "headline": "Reliance shares fall as refining margins come under pressure",
      "date": "2026-11-18"
    },
    {
      "headline": "Reliance announces board meeting to consider dividend",
      "date": "2026-11-15"
    },
    {
      "headline": "Brokerage upgrades Reliance on strong order book",
      "date": "2026-11-12"
    },
    {
      "headline": "Reliance faces regulatory probe over disclosures",
      "date": "2026-11-10"
    }
  ]
}
```

### 5.2 What is inside `sentiment_model.joblib`

| Key | Value |
|---|---|
| `model` | `DistilBertForSequenceClassification`: 6 layers, hidden size 768, 66,955,779 parameters, fine-tuned on finance sentences |
| `tokenizer` | BERT word-piece tokenizer, 30,522 word pieces |
| `labels` | negative, neutral, positive |
| `max_tokens` | 96 |

The file was saved on a GPU machine, so `_load_sentiment` maps its tensors to the CPU while loading.

### 5.3 Step 1: clean the list

Headlines are sorted newest first, exact repeats (ignoring case) are dropped, and the newest **10** are kept.

### 5.4 Step 2: text becomes numbers

"Reliance quarterly profit rises on strong retail growth"

```
tokens    = ['[CLS]', 'reliance', 'quarterly', 'profit', 'rises', 'on', 'strong', 'retail', 'growth', '[SEP]']
input_ids = [101, 17975, 12174, 5618, 9466, 2006, 2844, 7027, 3930, 102]
```

### 5.5 Step 3: the model call

```python
enc    = tokenizer(headlines, padding=True, truncation=True, max_length=96, return_tensors="pt")
logits = model(**enc).logits
probs  = torch.softmax(logits, -1)
```

For that headline:

| | negative | neutral | positive |
|---|---|---|---|
| raw logits | -1.5502 | -2.0310 | 3.5951 |
| probabilities (softmax) | 0.0058 | 0.0036 | 0.9907 |

### 5.6 Step 4: scores and labels

```
compound (per headline) = P(positive) - P(negative) = 0.9907 - 0.0058 = 0.9849
label                   = Positive if >= 0.05, Negative if <= -0.05, otherwise Neutral
score (overall)         = average of the compounds
                        = [(0.9849) + (-0.9121) + (0.0008) + (0.8978) + (-0.2253)] / 5 = 0.1492
```

```json
{
  "symbol": "RELIANCE.NS",
  "model": "DistilBERT",
  "model_version": "2026-11-26",
  "dummy": false,
  "run_timestamp": "2026-11-30T06:49:09+00:00",
  "score": 0.1492,
  "label": "Positive",
  "headline_count": 5,
  "latest_headline_date": "2026-11-20",
  "aggregation": "mean of P(positive) - P(negative), latest 10 unique headlines",
  "headlines": [
    {
      "headline": "Reliance quarterly profit rises on strong retail growth",
      "date": "2026-11-20",
      "compound": 0.9849,
      "label": "Positive",
      "probabilities": {
        "negative": 0.006,
        "neutral": 0.004,
        "positive": 0.991
      }
    },
    {
      "headline": "Reliance shares fall as refining margins come under pressure",
      "date": "2026-11-18",
      "compound": -0.9121,
      "label": "Negative",
      "probabilities": {
        "negative": 0.92,
        "neutral": 0.072,
        "positive": 0.008
      }
    },
    {
      "headline": "Reliance announces board meeting to consider dividend",
      "date": "2026-11-15",
      "compound": 0.0008,
      "label": "Neutral",
      "probabilities": {
        "negative": 0.002,
        "neutral": 0.995,
        "positive": 0.003
      }
    },
    {
      "headline": "Brokerage upgrades Reliance on strong order book",
      "date": "2026-11-12",
      "compound": 0.8978,
      "label": "Positive",
      "probabilities": {
        "negative": 0.01,
        "neutral": 0.082,
        "positive": 0.908
      }
    },
    {
      "headline": "Reliance faces regulatory probe over disclosures",
      "date": "2026-11-10",
      "compound": -0.2253,
      "label": "Negative",
      "probabilities": {
        "negative": 0.236,
        "neutral": 0.753,
        "positive": 0.011
      }
    }
  ]
}
```

The label is chosen from `compound`, not from the largest probability. A headline can be mostly "neutral" and still be labelled Negative if negative clearly outweighs positive.
The sample headlines are made up for this demo.

---

## 6. Errors you can get

| Status | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` | Missing key (normal mode only) |
| 422 | `INSUFFICIENT_HISTORY` | Fewer than 67 bars (volatility) or 60 scored days (anomalies) |
| 422 | `NO_MODEL_FOR_SYMBOL` | No anomaly model for that stock |
| 422 | (validation details) | JSON doesn't match the schema |
| 503 | `MODEL_UNAVAILABLE` | That model failed to load |

The Cloudflare deployment does **not** use these models; it uses simple dummy rules (`application/backend/worker/ml.js`).
