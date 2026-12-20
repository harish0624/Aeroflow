#!/usr/bin/env python3
"""
Aeroflow ML Inference Engine
Real-time congestion prediction for API endpoints.
"""
import pickle
import json
import numpy as np
import pandas as pd
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
MODEL_DIR = BASE_DIR / "ml" / "models"

FEATURE_COLS = [
    'lat_center', 'lon_center', 'aircraft_count', 'avg_mph', 'speed_std',
    'avg_alt', 'hour', 'day_of_week', 'stratum_LOW', 'stratum_MID', 'stratum_HIGH'
]

_clf = None
_reg = None
_scaler = None
_metrics = None

def _load_models():
    global _clf, _reg, _scaler, _metrics
    if _clf is None:
        with open(MODEL_DIR / "congestion_classifier.pkl", "rb") as f:
            _clf = pickle.load(f)
        with open(MODEL_DIR / "congestion_regressor.pkl", "rb") as f:
            _reg = pickle.load(f)
        with open(MODEL_DIR / "scaler.pkl", "rb") as f:
            _scaler = pickle.load(f)
        with open(MODEL_DIR / "model_metrics.json", "r") as f:
            _metrics = json.load(f)

def predict(lat, lon, aircraft_count, avg_mph, speed_std, avg_alt, hour, day_of_week, alt_stratum="HIGH"):
    """
    Predict congestion index and level for given airspace parameters.
    Returns dict with score, level, holding_prob, confidence.
    """
    _load_models()

    stratum_LOW = 1 if alt_stratum == "LOW" else 0
    stratum_MID = 1 if alt_stratum == "MID" else 0
    stratum_HIGH = 1 if alt_stratum == "HIGH" else 0

    features = pd.DataFrame([{
        'lat_center': float(lat),
        'lon_center': float(lon),
        'aircraft_count': float(aircraft_count),
        'avg_mph': float(avg_mph),
        'speed_std': float(speed_std),
        'avg_alt': float(avg_alt),
        'hour': float(hour),
        'day_of_week': float(day_of_week),
        'stratum_LOW': stratum_LOW,
        'stratum_MID': stratum_MID,
        'stratum_HIGH': stratum_HIGH
    }], columns=FEATURE_COLS)

    scaled = _scaler.transform(features)

    level_idx = int(_clf.predict(scaled)[0])
    level_proba = _clf.predict_proba(scaled)[0]
    congestion_score = float(np.clip(_reg.predict(scaled)[0], 5.0, 100.0))

    class_map = {0: "LOW", 1: "MODERATE", 2: "SEVERE"}
    level = class_map.get(level_idx, "LOW")
    confidence = round(float(max(level_proba)) * 100, 1)

    # Estimate holding probability
    if level == "SEVERE":
        holding_prob = round(min(98.0, 50.0 + (congestion_score - 70.0) * 1.6), 1)
    elif level == "MODERATE":
        holding_prob = round(min(50.0, 15.0 + (congestion_score - 38.0) * 1.1), 1)
    else:
        holding_prob = round(max(2.0, congestion_score * 0.4), 1)

    return {
        "congestion_score": round(congestion_score, 1),
        "congestion_level": level,
        "holding_prob": holding_prob,
        "confidence": confidence,
        "level_probabilities": {
            "LOW": round(float(level_proba[0]) * 100, 1),
            "MODERATE": round(float(level_proba[1]) * 100, 1),
            "SEVERE": round(float(level_proba[2]) * 100, 1),
        }
    }

def get_model_metrics():
    _load_models()
    return _metrics
