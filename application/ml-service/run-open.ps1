# Local only: ML service with NO authorization, so you can call it from a browser. Listens on 127.0.0.1:8000.
#   http://127.0.0.1:8000/docs            try any endpoint
#   http://127.0.0.1:8000/demo/volatility (also /demo/anomalies, /demo/sentiment; add /input to see the request)
$env:ML_OPEN_API = "1"
Set-Location $PSScriptRoot
& "$PSScriptRoot\.venv\Scripts\python.exe" -m uvicorn main:app --host 127.0.0.1 --port 8000
