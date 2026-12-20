#!/usr/bin/env python3
"""
Aeroflow Machine Learning Training Pipeline
Trains Random Forest Classifier & Gradient Boosting Regressor on Hadoop-aggregated
ADS-B airspace telemetry to predict traffic congestion index, level, and holding risks.
"""
import os
import json
import pickle
import numpy as np
import pandas as pd
from pathlib import Path
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import StandardScaler
from sklearn.ensemble import RandomForestClassifier, GradientBoostingRegressor
from sklearn.metrics import (
    accuracy_score, precision_recall_fscore_support, confusion_matrix,
    r2_score, mean_absolute_error, mean_squared_error
)

BASE_DIR = Path(__file__).resolve().parent.parent
HADOOP_CSV = BASE_DIR / "data" / "hadoop_sector_congestion.csv"
MODEL_DIR = BASE_DIR / "ml" / "models"
MODEL_DIR.mkdir(parents=True, exist_ok=True)

def parse_time_features(df):
    """Extracts temporal features from time_slot (e.g., '2022-11-12_02')."""
    hours = []
    days = []
    
    for slot in df['time_slot']:
        try:
            date_part, hour_part = slot.split('_')
            dt = pd.to_datetime(date_part)
            hours.append(int(hour_part))
            days.append(dt.dayofweek)
        except Exception:
            hours.append(12)
            days.append(2)
            
    df['hour'] = hours
    df['day_of_week'] = days
    return df

def encode_stratum(df):
    """One-hot encodes altitude stratum: LOW, MID, HIGH."""
    df['stratum_LOW'] = (df['alt_stratum'] == 'LOW').astype(int)
    df['stratum_MID'] = (df['alt_stratum'] == 'MID').astype(int)
    df['stratum_HIGH'] = (df['alt_stratum'] == 'HIGH').astype(int)
    return df

def train():
    print("============================================================")
    print("[*] AEROFLOW MACHINE LEARNING TRAINING PIPELINE")
    print(f"[*] Reading Hadoop Aggregated Telemetry: {HADOOP_CSV}")
    print("============================================================")

    if not HADOOP_CSV.exists():
        raise FileNotFoundError(f"{HADOOP_CSV} not found! Run hadoop/run_hadoop.py first.")

    df = pd.read_csv(HADOOP_CSV)
    print(f"[*] Loaded {len(df):,} aggregated sector records.")

    df = parse_time_features(df)
    df = encode_stratum(df)

    feature_cols = [
        'lat_center', 'lon_center', 'aircraft_count', 'avg_mph', 'speed_std',
        'avg_alt', 'hour', 'day_of_week', 'stratum_LOW', 'stratum_MID', 'stratum_HIGH'
    ]

    X = df[feature_cols].copy()
    y_reg = df['congestion_score'].values
    y_clf = df['congestion_level'].values

    # Mapping for classification
    label_map = {"LOW": 0, "MODERATE": 1, "SEVERE": 2}
    inv_label_map = {0: "LOW", 1: "MODERATE", 2: "SEVERE"}
    y_clf_encoded = np.array([label_map.get(lvl, 0) for lvl in y_clf])

    X_train, X_test, y_reg_train, y_reg_test, y_clf_train, y_clf_test = train_test_split(
        X, y_reg, y_clf_encoded, test_size=0.2, random_state=42, stratify=y_clf_encoded
    )

    print(f"[*] Training Split: {len(X_train):,} samples, Test Split: {len(X_test):,} samples")

    # Scaler
    scaler = StandardScaler()
    X_train_scaled = scaler.fit_transform(X_train)
    X_test_scaled = scaler.transform(X_test)

    # 1. Train Random Forest Classifier
    print("[1/2] Training Random Forest Congestion Classifier...")
    clf = RandomForestClassifier(
        n_estimators=120,
        max_depth=14,
        class_weight="balanced",
        random_state=42,
        n_jobs=-1
    )
    clf.fit(X_train_scaled, y_clf_train)
    y_clf_pred = clf.predict(X_test_scaled)

    acc = accuracy_score(y_clf_test, y_clf_pred)
    prec, rec, f1, _ = precision_recall_fscore_support(y_clf_test, y_clf_pred, average="weighted", zero_division=0)
    cm = confusion_matrix(y_clf_test, y_clf_pred).tolist()

    print(f"      Classification Accuracy: {acc*100:.2f}% | F1-Score: {f1:.4f}")

    # 2. Train Gradient Boosting Regressor
    print("[2/2] Training Gradient Boosting Congestion Regressor...")
    reg = GradientBoostingRegressor(
        n_estimators=100,
        learning_rate=0.1,
        max_depth=6,
        random_state=42
    )
    reg.fit(X_train_scaled, y_reg_train)
    y_reg_pred = reg.predict(X_test_scaled)

    r2 = r2_score(y_reg_test, y_reg_pred)
    mae = mean_absolute_error(y_reg_test, y_reg_pred)
    rmse = np.sqrt(mean_squared_error(y_reg_test, y_reg_pred))

    print(f"      Regression R2 Score: {r2:.4f} | MAE: {mae:.2f} pts | RMSE: {rmse:.2f} pts")

    # Feature Importances
    importances = clf.feature_importances_
    feat_imp = sorted(zip(feature_cols, [round(float(x), 4) for x in importances]), key=lambda x: x[1], reverse=True)

    # Save artifacts
    with open(MODEL_DIR / "congestion_classifier.pkl", "wb") as f:
        pickle.dump(clf, f)
        
    with open(MODEL_DIR / "congestion_regressor.pkl", "wb") as f:
        pickle.dump(reg, f)
        
    with open(MODEL_DIR / "scaler.pkl", "wb") as f:
        pickle.dump(scaler, f)

    metrics = {
        "model_type": "Ensemble (Random Forest Classifier + Gradient Boosting Regressor)",
        "training_dataset_records": len(df),
        "test_records": len(X_test),
        "feature_columns": feature_cols,
        "classification": {
            "accuracy": round(float(acc), 4),
            "precision": round(float(prec), 4),
            "recall": round(float(rec), 4),
            "f1_score": round(float(f1), 4),
            "confusion_matrix": cm,
            "classes": ["LOW", "MODERATE", "SEVERE"]
        },
        "regression": {
            "r2_score": round(float(r2), 4),
            "mae": round(float(mae), 4),
            "rmse": round(float(rmse), 4)
        },
        "feature_importance": [{"feature": k, "importance": v} for k, v in feat_imp]
    }

    with open(MODEL_DIR / "model_metrics.json", "w") as f:
        json.dump(metrics, f, indent=2)

    print("\n============================================================")
    print("[*] MODEL TRAINING COMPLETE")
    print(f"[*] Artifacts saved to: {MODEL_DIR}")
    print(f"[*] Metrics summary:")
    print(f"    - Accuracy: {metrics['classification']['accuracy']*100:.2f}%")
    print(f"    - F1 Score: {metrics['classification']['f1_score']:.4f}")
    print(f"    - R2 Score: {metrics['regression']['r2_score']:.4f}")
    print(f"    - Top Feature: {feat_imp[0][0]} ({feat_imp[0][1]*100:.1f}%)")
    print("============================================================")

    return metrics

if __name__ == "__main__":
    train()
