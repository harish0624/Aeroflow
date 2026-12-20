#!/usr/bin/env python3
"""
Aeroflow Flask REST API Backend
Serves ADS-B telemetry, sector congestion analytics, ML predictions, and Hadoop job management.
"""
import sys
import os
import json
import csv
import math
import time
import subprocess
from pathlib import Path
from datetime import datetime
from flask import Flask, jsonify, request, Response, send_from_directory
from flask_cors import CORS

BASE_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIR = BASE_DIR / "frontend"
sys.path.insert(0, str(BASE_DIR))

from ml.predict import predict as ml_predict, get_model_metrics

app = Flask(__name__, static_folder=str(FRONTEND_DIR))
CORS(app)

# ─── Frontend Static Serving ──────────────────────────────────────────────────
@app.route("/")
def index():
    return send_from_directory(FRONTEND_DIR, "index.html")

@app.route("/css/<path:filename>")
def serve_css(filename):
    return send_from_directory(FRONTEND_DIR / "css", filename)

@app.route("/js/<path:filename>")
def serve_js(filename):
    return send_from_directory(FRONTEND_DIR / "js", filename)

# ─── Data Caching ─────────────────────────────────────────────────────────────
_flights_cache = None
_sectors_cache = None
_analytics_cache = None

def load_flights():
    global _flights_cache
    if _flights_cache is not None:
        return _flights_cache
    
    csv_path = BASE_DIR / "aircraft-data_nov_dec.csv"
    flights = []
    
    with open(csv_path, "r", encoding="utf-8", errors="ignore") as f:
        reader = csv.DictReader(f)
        for i, row in enumerate(reader):
            try:
                flights.append({
                    "id": i,
                    "flight": row["flight"].strip() or "UNKNOWN",
                    "tail_number": row["tail_number"].strip(),
                    "lat": float(row["lat"]),
                    "lon": float(row["long"]),
                    "alt": int(float(row["alt"])),
                    "mph": int(float(row["mph"])),
                    "manufacturer": row["manufacturer"].strip() or "N/A",
                    "model": row["model"].strip() or "N/A",
                    "reg_owner": row["reg_owner"].strip() or "N/A",
                    "reg_city": row["reg_city"].strip() or "N/A",
                    "reg_state": row["reg_state"].strip() or "N/A",
                    "squawk": row["squawk"].strip() or "1200",
                    "spotted": row["spotted"].strip(),
                })
            except (ValueError, KeyError):
                continue
    
    _flights_cache = flights
    return flights

def load_sectors():
    global _sectors_cache
    if _sectors_cache is not None:
        return _sectors_cache
    
    csv_path = BASE_DIR / "data" / "hadoop_sector_congestion.csv"
    sectors = []
    
    with open(csv_path, "r", encoding="utf-8", errors="ignore") as f:
        reader = csv.DictReader(f)
        for row in reader:
            try:
                sectors.append({
                    "sector_id": row["sector_id"],
                    "alt_stratum": row["alt_stratum"],
                    "time_slot": row["time_slot"],
                    "lat_center": float(row["lat_center"]),
                    "lon_center": float(row["lon_center"]),
                    "aircraft_count": int(row["aircraft_count"]),
                    "avg_mph": float(row["avg_mph"]),
                    "speed_std": float(row["speed_std"]),
                    "avg_alt": float(row["avg_alt"]),
                    "congestion_score": float(row["congestion_score"]),
                    "congestion_level": row["congestion_level"],
                    "holding_prob": float(row["holding_prob"]),
                    "bottleneck": int(row["bottleneck"]),
                    "flight_sample": row["flight_sample"].split(";")[:5],
                })
            except (ValueError, KeyError):
                continue
    
    _sectors_cache = sectors
    return sectors

def load_analytics():
    global _analytics_cache
    if _analytics_cache is not None:
        return _analytics_cache
    
    flights = load_flights()
    sectors = load_sectors()
    
    # Hourly distribution
    hour_counts = [0] * 24
    for f in flights:
        try:
            spotted = f["spotted"]
            # Extract hour from "11/7/22 13:30"
            time_part = spotted.split(" ")[1] if " " in spotted else "00:00"
            hour = int(time_part.split(":")[0])
            if 0 <= hour < 24:
                hour_counts[hour] += 1
        except Exception:
            pass
    
    # Carrier breakdown
    carrier_map = {}
    for f in flights:
        flight = f["flight"]
        prefix = ""
        if flight[:3].isalpha():
            prefix = flight[:3]
        elif flight[:2].isalpha():
            prefix = flight[:2]
        else:
            prefix = "OTHER"
        carrier_map[prefix] = carrier_map.get(prefix, 0) + 1
    
    top_carriers = sorted(carrier_map.items(), key=lambda x: x[1], reverse=True)[:12]
    
    # Speed distribution buckets
    speed_buckets = {"<300": 0, "300-400": 0, "400-500": 0, "500-600": 0, ">600": 0}
    for f in flights:
        mph = f["mph"]
        if mph < 300: speed_buckets["<300"] += 1
        elif mph < 400: speed_buckets["300-400"] += 1
        elif mph < 500: speed_buckets["400-500"] += 1
        elif mph < 600: speed_buckets["500-600"] += 1
        else: speed_buckets[">600"] += 1
    
    # Altitude distribution
    alt_buckets = {"LOW(<10k)": 0, "MID(10-25k)": 0, "HIGH(>25k)": 0}
    for f in flights:
        alt = f["alt"]
        if alt < 10000: alt_buckets["LOW(<10k)"] += 1
        elif alt < 25000: alt_buckets["MID(10-25k)"] += 1
        else: alt_buckets["HIGH(>25k)"] += 1
    
    # Manufacturer stats
    mfr_map = {}
    for f in flights:
        mfr = f["manufacturer"]
        if mfr and mfr != "N/A":
            mfr_map[mfr] = mfr_map.get(mfr, 0) + 1
    top_mfr = sorted(mfr_map.items(), key=lambda x: x[1], reverse=True)[:8]
    
    # Hotspot sectors (SEVERE)
    severe_sectors = [s for s in sectors if s["congestion_level"] == "SEVERE"]
    moderate_sectors = [s for s in sectors if s["congestion_level"] == "MODERATE"]
    
    _analytics_cache = {
        "hourly_traffic": [{"hour": h, "count": c} for h, c in enumerate(hour_counts)],
        "top_carriers": [{"callsign_prefix": k, "count": v} for k, v in top_carriers],
        "speed_distribution": [{"range": k, "count": v} for k, v in speed_buckets.items()],
        "altitude_distribution": [{"band": k, "count": v} for k, v in alt_buckets.items()],
        "top_manufacturers": [{"name": k, "count": v} for k, v in top_mfr],
        "severe_sectors_count": len(severe_sectors),
        "moderate_sectors_count": len(moderate_sectors),
        "peak_hour": hour_counts.index(max(hour_counts)),
        "peak_hour_count": max(hour_counts),
        "total_flights": len(flights),
        "total_sectors_analyzed": len(sectors),
    }
    
    return _analytics_cache


# ─── API Routes ────────────────────────────────────────────────────────────────

@app.route("/api/status")
def api_status():
    summary_path = BASE_DIR / "data" / "hadoop_job_summary.json"
    metrics_path = BASE_DIR / "ml" / "models" / "model_metrics.json"
    
    hadoop_status = {}
    if summary_path.exists():
        with open(summary_path) as f:
            hadoop_status = json.load(f)
    
    model_status = {}
    if metrics_path.exists():
        with open(metrics_path) as f:
            model_status = json.load(f)

    return jsonify({
        "system": "Aeroflow ADS-B Flight Congestion Prediction Platform",
        "version": "1.0.0",
        "hadoop": {
            "installed": hadoop_status.get("wsl_hadoop_installed", False),
            "home": hadoop_status.get("hadoop_home", "/usr/local/hadoop"),
            "job_id": hadoop_status.get("job_id", "N/A"),
            "records_processed": hadoop_status.get("total_records_processed", 0),
            "sectors_aggregated": hadoop_status.get("reduce_output_sectors", 0),
            "last_run": hadoop_status.get("timestamp", "Never"),
            "status": hadoop_status.get("status", "NOT_RUN"),
            "execution_time_s": hadoop_status.get("execution_time_seconds", 0),
            "congestion_distribution": hadoop_status.get("congestion_distribution", {}),
        },
        "model": {
            "type": model_status.get("model_type", "N/A"),
            "accuracy": model_status.get("classification", {}).get("accuracy", 0),
            "f1_score": model_status.get("classification", {}).get("f1_score", 0),
            "r2_score": model_status.get("regression", {}).get("r2_score", 0),
            "mae": model_status.get("regression", {}).get("mae", 0),
        },
        "dataset": {
            "source": "ADS-B Transponder Telemetry (SoCal Airspace)",
            "period": "November 2022 – January 2023",
            "file": "aircraft-data_nov_dec.csv",
            "total_flights": 30947,
            "unique_flights": 7289,
            "area": "Southern California (LAX TCA + Surrounding Sectors)",
        },
        "timestamp": datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S UTC")
    })


@app.route("/api/flights")
def api_flights():
    flights = load_flights()
    
    page = int(request.args.get("page", 1))
    per_page = int(request.args.get("per_page", 50))
    search = request.args.get("search", "").upper()
    alt_filter = request.args.get("alt", "")  # LOW, MID, HIGH
    
    filtered = flights
    
    if search:
        filtered = [f for f in filtered if search in f["flight"].upper() or search in f["tail_number"].upper() or search in f["model"].upper()]
    
    if alt_filter == "LOW":
        filtered = [f for f in filtered if f["alt"] < 10000]
    elif alt_filter == "MID":
        filtered = [f for f in filtered if 10000 <= f["alt"] < 25000]
    elif alt_filter == "HIGH":
        filtered = [f for f in filtered if f["alt"] >= 25000]
    
    total = len(filtered)
    start = (page - 1) * per_page
    paged = filtered[start:start + per_page]
    
    return jsonify({
        "flights": paged,
        "total": total,
        "page": page,
        "per_page": per_page,
        "pages": math.ceil(total / per_page),
    })


@app.route("/api/sectors")
def api_sectors():
    sectors = load_sectors()
    
    level_filter = request.args.get("level", "")  # SEVERE, MODERATE, LOW
    stratum_filter = request.args.get("stratum", "")
    limit = int(request.args.get("limit", 500))
    
    filtered = sectors
    if level_filter:
        filtered = [s for s in filtered if s["congestion_level"] == level_filter.upper()]
    if stratum_filter:
        filtered = [s for s in filtered if s["alt_stratum"] == stratum_filter.upper()]
    
    # For radar view: aggregate by sector_id (get peak reading per sector location)
    sector_peaks = {}
    for s in filtered:
        key = (s["sector_id"], s["alt_stratum"])
        if key not in sector_peaks or s["congestion_score"] > sector_peaks[key]["congestion_score"]:
            sector_peaks[key] = s
    
    peak_list = sorted(sector_peaks.values(), key=lambda x: x["congestion_score"], reverse=True)[:limit]
    
    return jsonify({
        "sectors": peak_list,
        "total": len(sector_peaks),
        "severe_count": sum(1 for s in sector_peaks.values() if s["congestion_level"] == "SEVERE"),
        "moderate_count": sum(1 for s in sector_peaks.values() if s["congestion_level"] == "MODERATE"),
        "low_count": sum(1 for s in sector_peaks.values() if s["congestion_level"] == "LOW"),
    })


@app.route("/api/predict", methods=["POST"])
def api_predict():
    data = request.get_json(silent=True) or {}
    
    try:
        result = ml_predict(
            lat=data.get("lat", 34.5),
            lon=data.get("lon", -118.2),
            aircraft_count=data.get("aircraft_count", 5),
            avg_mph=data.get("avg_mph", 460),
            speed_std=data.get("speed_std", 25),
            avg_alt=data.get("avg_alt", 28000),
            hour=data.get("hour", 14),
            day_of_week=data.get("day_of_week", 2),
            alt_stratum=data.get("alt_stratum", "HIGH"),
        )
        result["input"] = data
        result["timestamp"] = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S UTC")
        return jsonify(result)
    except Exception as e:
        return jsonify({"error": str(e)}), 400


@app.route("/api/analytics")
def api_analytics():
    return jsonify(load_analytics())


@app.route("/api/hadoop/run", methods=["POST"])
def api_hadoop_run():
    def generate():
        yield "data: {\"status\": \"STARTING\", \"message\": \"Initiating Hadoop MapReduce job...\"}\n\n"
        
        runner_path = BASE_DIR / "hadoop" / "run_hadoop.py"
        proc = subprocess.Popen(
            [sys.executable, str(runner_path)],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            cwd=str(BASE_DIR)
        )
        
        for line in proc.stdout:
            line = line.rstrip()
            if line:
                payload = json.dumps({"status": "RUNNING", "message": line})
                yield f"data: {payload}\n\n"
        
        proc.wait()
        
        # Reload caches
        global _sectors_cache, _analytics_cache
        _sectors_cache = None
        _analytics_cache = None
        
        if proc.returncode == 0:
            yield "data: {\"status\": \"COMPLETE\", \"message\": \"Hadoop job completed successfully.\"}\n\n"
        else:
            yield "data: {\"status\": \"FAILED\", \"message\": \"Hadoop job failed. Check logs.\"}\n\n"
    
    return Response(generate(), mimetype="text/event-stream",
                    headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@app.route("/api/hadoop/status")
def api_hadoop_status():
    summary_path = BASE_DIR / "data" / "hadoop_job_summary.json"
    if summary_path.exists():
        with open(summary_path) as f:
            return jsonify(json.load(f))
    return jsonify({"status": "NOT_RUN"})


if __name__ == "__main__":
    print("[*] Aeroflow Backend API starting on http://localhost:5000")
    # Pre-load data
    load_flights()
    load_sectors()
    load_analytics()
    app.run(host="0.0.0.0", port=5000, debug=False)
