#!/usr/bin/env python3
"""
Aeroflow Hadoop MapReduce - Airspace Sector Congestion Reducer
Aggregates 4D sector partitions and computes density, velocity variance,
congestion scoring, and holding pattern risks.
"""
import sys
import math

# Baseline sector capacity thresholds by altitude stratum
CAPACITY_BASELINE = {
    "LOW": 7,     # Approach/Departure airspace requires wider separation
    "MID": 11,    # Intermediate transition corridor
    "HIGH": 15    # Enroute cruising airway
}

def calculate_variance(values, mean_val):
    if len(values) <= 1:
        return 0.0
    return sum((x - mean_val) ** 2 for x in values) / (len(values) - 1)

def compute_congestion_metrics(alt_stratum, speeds, alts, aircraft_count):
    capacity = CAPACITY_BASELINE.get(alt_stratum, 10)
    density_ratio = aircraft_count / float(capacity)
    
    avg_speed = sum(speeds) / len(speeds) if speeds else 0.0
    speed_var = calculate_variance(speeds, avg_speed)
    speed_std = math.sqrt(speed_var)
    
    avg_alt = sum(alts) / len(alts) if alts else 0.0
    alt_var = calculate_variance(alts, avg_alt)
    alt_std = math.sqrt(alt_var)

    # Congestion score factors:
    # 1. Density overload factor (0 - 60 pts)
    density_score = min(60.0, density_ratio * 40.0)
    
    # 2. Speed variance factor (0 - 25 pts) - frequent speed adjustments indicate vectoring
    speed_dispersion_ratio = min(1.0, speed_std / 75.0)
    speed_score = speed_dispersion_ratio * 25.0
    
    # 3. Low altitude congestion penalty (0 - 15 pts) - conflict risk higher in terminal airspace
    alt_penalty = 15.0 if (alt_stratum == "LOW" and aircraft_count >= 5) else (8.0 if alt_stratum == "MID" and aircraft_count >= 8 else 0.0)
    
    total_score = min(100.0, max(5.0, density_score + speed_score + alt_penalty))
    congestion_score = round(total_score, 1)

    # Categorical level
    if congestion_score >= 70.0:
        congestion_level = "SEVERE"
        holding_prob = round(min(98.0, 50.0 + (congestion_score - 70.0) * 1.6), 1)
        bottleneck = 1
    elif congestion_score >= 38.0:
        congestion_level = "MODERATE"
        holding_prob = round(min(50.0, 15.0 + (congestion_score - 38.0) * 1.1), 1)
        bottleneck = 0
    else:
        congestion_level = "LOW"
        holding_prob = round(max(2.0, congestion_score * 0.4), 1)
        bottleneck = 0

    return congestion_score, congestion_level, holding_prob, bottleneck, avg_speed, speed_std, avg_alt

def emit_sector(current_key, records):
    if not records:
        return
        
    parts = current_key.split('|')
    if len(parts) != 3:
        return
        
    sector_id, alt_stratum, time_slot = parts[0], parts[1], parts[2]
    
    speeds = []
    alts = []
    lats = []
    lons = []
    flights = []
    
    for r in records:
        tokens = r.split(',')
        if len(tokens) >= 6:
            flight = tokens[0]
            lat = float(tokens[2])
            lon = float(tokens[3])
            alt = float(tokens[4])
            mph = float(tokens[5])
            
            speeds.append(mph)
            alts.append(alt)
            lats.append(lat)
            lons.append(lon)
            flights.append(flight)
            
    aircraft_count = len(records)
    center_lat = round(sum(lats) / len(lats), 4) if lats else 34.5
    center_lon = round(sum(lons) / len(lons), 4) if lons else -118.2
    
    score, level, holding_prob, bottleneck, avg_mph, speed_std, avg_alt = compute_congestion_metrics(
        alt_stratum, speeds, alts, aircraft_count
    )
    
    # Reducer TSV format:
    # sector_id, alt_stratum, time_slot, center_lat, center_lon, aircraft_count, avg_mph, speed_std, avg_alt, congestion_score, congestion_level, holding_prob, bottleneck, flight_sample
    flight_sample = ";".join(flights[:5])
    print(f"{sector_id}\t{alt_stratum}\t{time_slot}\t{center_lat}\t{center_lon}\t{aircraft_count}\t{avg_mph:.1f}\t{speed_std:.1f}\t{avg_alt:.0f}\t{score}\t{level}\t{holding_prob}\t{bottleneck}\t{flight_sample}")

def main():
    current_key = None
    records = []

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
            
        parts = line.split('\t', 1)
        if len(parts) != 2:
            continue
            
        key, val = parts[0], parts[1]
        
        if current_key and key != current_key:
            emit_sector(current_key, records)
            records = []
            
        current_key = key
        records.append(val)

    if current_key and records:
        emit_sector(current_key, records)

if __name__ == "__main__":
    main()
