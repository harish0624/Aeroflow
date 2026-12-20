#!/usr/bin/env python3
"""
Aeroflow Hadoop MapReduce - Spatiotemporal Airspace Congestion Mapper
Maps raw ADS-B transponder messages into 4D Airspace Sectors & Time Slots.
"""
import sys
import csv
from datetime import datetime

# Sector grid resolution in degrees (~15km x 18km cells)
LAT_STEP = 0.15
LON_STEP = 0.20
LAT_ORIGIN = 33.80
LON_ORIGIN = -119.40

def get_altitude_stratum(alt_ft):
    if alt_ft < 10000:
        return "LOW"    # Approach / Departure Terminal Airspace
    elif alt_ft < 25000:
        return "MID"    # Transition / Regional Corridor
    else:
        return "HIGH"   # High Enroute Cruise Airway

def parse_time_slot(spotted_str):
    """
    Parses '11/7/22 13:30' into standard slot key: '2022-11-07_13'
    """
    try:
        parts = spotted_str.strip().split()
        if len(parts) == 2:
            date_part, time_part = parts
            d_tokens = date_part.split('/')
            if len(d_tokens) == 3:
                m, d, y = int(d_tokens[0]), int(d_tokens[1]), int(d_tokens[2])
                if y < 100:
                    y += 2000
                h = int(time_part.split(':')[0])
                return f"{y:04d}-{m:02d}-{d:02d}_{h:02d}"
    except Exception:
        pass
    return "UNKNOWN_TIME"

def main():
    reader = csv.reader(sys.stdin)
    is_first = True
    
    for row in reader:
        if not row or len(row) < 14:
            continue
            
        # Skip header
        if is_first and ("flight" in row[0].lower() or "lat" in row[3].lower()):
            is_first = False
            continue
        is_first = False

        flight = row[0].strip() or "UNKNOWN"
        tail_number = row[1].strip() or "UNKNOWN"
        
        try:
            lon = float(row[2])
            lat = float(row[3])
            alt = float(row[4])
            mph = float(row[12])
        except (ValueError, IndexError):
            continue

        manufacturer = row[5].strip() or "GENERIC"
        model = row[6].strip() or "GENERIC"
        squawk = row[11].strip() or "1200"
        spotted = row[13].strip()

        # Compute 2D spatial sector bin
        lat_bin = int((lat - LAT_ORIGIN) / LAT_STEP)
        lon_bin = int((abs(lon) - abs(LON_ORIGIN + 2.6)) / LON_STEP)
        
        # Keep within valid bounds
        lat_bin = max(0, min(12, lat_bin))
        lon_bin = max(0, min(15, lon_bin))
        
        sector_id = f"SEC-{lat_bin:02d}-{lon_bin:02d}"
        alt_stratum = get_altitude_stratum(alt)
        time_slot = parse_time_slot(spotted)

        # 4D MapReduce key: sector, altitude band, time slot
        key = f"{sector_id}|{alt_stratum}|{time_slot}"
        
        # Emitted value: flight,tail,lat,lon,alt,mph,squawk,manufacturer,model
        val = f"{flight},{tail_number},{lat:.4f},{lon:.4f},{alt:.0f},{mph:.0f},{squawk},{manufacturer},{model}"
        print(f"{key}\t{val}")

if __name__ == "__main__":
    main()
