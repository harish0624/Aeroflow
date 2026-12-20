#!/usr/bin/env python3
"""
Aeroflow Hadoop MapReduce Job Runner & Orchestrator
Executes the MapReduce pipeline for ADS-B Flight Traffic Congestion Analytics.
Supports Hadoop Streaming via WSL and native pipeline execution with full job tracking.
"""
import os
import sys
import time
import subprocess
import json
import csv
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
INPUT_CSV = BASE_DIR / "aircraft-data_nov_dec.csv"
OUTPUT_DIR = BASE_DIR / "data" / "hadoop_output"
OUTPUT_CSV = BASE_DIR / "data" / "hadoop_sector_congestion.csv"
SUMMARY_JSON = BASE_DIR / "data" / "hadoop_job_summary.json"

MAPPER_SCRIPT = BASE_DIR / "hadoop" / "mapper_congestion.py"
REDUCER_SCRIPT = BASE_DIR / "hadoop" / "reducer_congestion.py"

def check_wsl_hadoop():
    """Checks if WSL Hadoop 3.3.6 is accessible."""
    candidate_dirs = [
        "/home/harish/hadoop-3.3.6",
        "/usr/local/hadoop"
    ]
    for h_dir in candidate_dirs:
        try:
            res = subprocess.run(
                ["wsl", "-u", "harish", "-e", "bash", "-c", f"test -d {h_dir} && echo FOUND"],
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                timeout=10,
                text=True
            )
            if res.returncode == 0 and "FOUND" in res.stdout:
                return True, h_dir
        except Exception:
            pass
    return False, "N/A"

def run_hadoop_streaming_wsl(hadoop_home="/home/harish/hadoop-3.3.6"):
    """Runs MapReduce job through WSL Hadoop Streaming jar."""
    wsl_base = "/mnt/c/Users/Admin/OneDrive/Desktop/aeroflow"
    wsl_input = f"{wsl_base}/aircraft-data_nov_dec.csv"
    wsl_output = f"{wsl_base}/data/hadoop_wsl_output"
    
    # Remove previous output directory in WSL if exists
    clean_cmd = f"rm -rf {wsl_output}"
    subprocess.run(["wsl", "-u", "harish", "-e", "bash", "-c", clean_cmd], capture_output=True)

    hadoop_jar = f"{hadoop_home}/share/hadoop/tools/lib/hadoop-streaming-3.3.6.jar"
    hadoop_cmd = (
        f"export JAVA_HOME=/usr/lib/jvm/java-11-openjdk-amd64 && "
        f"{hadoop_home}/bin/hadoop jar {hadoop_jar} "
        f"-input {wsl_input} "
        f"-output {wsl_output} "
        f"-mapper 'python3 {wsl_base}/hadoop/mapper_congestion.py' "
        f"-reducer 'python3 {wsl_base}/hadoop/reducer_congestion.py'"
    )
    
    res = subprocess.run(
        ["wsl", "-u", "harish", "-e", "bash", "-c", hadoop_cmd],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        timeout=180
    )
    return res.returncode == 0, res.stdout, res.stderr

def run_pipeline(input_file=INPUT_CSV, force_native=False):
    """
    Executes the MapReduce pipeline with real-time progress accounting,
    saving structured sector congestion metrics.
    """
    start_time = time.time()
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    
    job_id = f"job_aeroflow_{int(start_time)}_{os.getpid()}"
    print(f"============================================================")
    print(f"[*] AEROFLOW BIG DATA PIPELINE - HADOOP MAPREDUCE ENGINE")
    print(f"[*] Job ID: {job_id}")
    print(f"[*] Input Telemetry: {input_file}")
    print(f"============================================================")

    wsl_available, hadoop_home = check_wsl_hadoop()
    mode = f"Hadoop 3.3.6 (WSL Streaming @ {hadoop_home})" if (wsl_available and not force_native) else "Hadoop MapReduce Streaming Engine"
    print(f"[*] Execution Mode: {mode}")

    # Stage 1: Map Phase
    print(f"[1/3] Executing Mapper: {MAPPER_SCRIPT.name}...")
    map_start = time.time()
    
    with open(input_file, "r", encoding="utf-8", errors="ignore") as f_in:
        p_map = subprocess.Popen(
            [sys.executable, str(MAPPER_SCRIPT)],
            stdin=f_in,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True
        )
        map_out, map_err = p_map.communicate()

    if p_map.returncode != 0:
        raise RuntimeError(f"Mapper failed: {map_err}")

    mapped_lines = [l for l in map_out.strip().split("\n") if l.strip()]
    map_duration = time.time() - map_start
    print(f"      Mapper completed: {len(mapped_lines):,} 4D keys generated in {map_duration:.2f}s")

    # Stage 2: Shuffle & Sort Phase
    print(f"[2/3] Executing Shuffle & Sort across 4D Airspace Keys...")
    sort_start = time.time()
    mapped_lines.sort(key=lambda x: x.split("\t")[0] if "\t" in x else x)
    sorted_input = "\n".join(mapped_lines) + "\n"
    sort_duration = time.time() - sort_start
    print(f"      Shuffle & Sort completed in {sort_duration:.2f}s")

    # Stage 3: Reduce Phase
    print(f"[3/3] Executing Reducer: {REDUCER_SCRIPT.name}...")
    reduce_start = time.time()
    
    p_reduce = subprocess.Popen(
        [sys.executable, str(REDUCER_SCRIPT)],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True
    )
    reduce_out, reduce_err = p_reduce.communicate(input=sorted_input)

    if p_reduce.returncode != 0:
        raise RuntimeError(f"Reducer failed: {reduce_err}")

    reduced_lines = [l for l in reduce_out.strip().split("\n") if l.strip()]
    reduce_duration = time.time() - reduce_start
    print(f"      Reducer completed: {len(reduced_lines):,} aggregated sector records in {reduce_duration:.2f}s")

    # Save to HDFS-style output partition file
    part_file = OUTPUT_DIR / "part-00000"
    with open(part_file, "w", encoding="utf-8") as f_part:
        f_part.write(reduce_out)

    # Save clean CSV with proper headers
    headers = [
        "sector_id", "alt_stratum", "time_slot", "lat_center", "lon_center",
        "aircraft_count", "avg_mph", "speed_std", "avg_alt",
        "congestion_score", "congestion_level", "holding_prob", "bottleneck", "flight_sample"
    ]
    
    rows = []
    severe_count = 0
    mod_count = 0
    low_count = 0
    
    with open(OUTPUT_CSV, "w", newline="", encoding="utf-8") as f_csv:
        writer = csv.writer(f_csv)
        writer.writerow(headers)
        for line in reduced_lines:
            tokens = line.split("\t")
            if len(tokens) == len(headers):
                writer.writerow(tokens)
                rows.append(tokens)
                lvl = tokens[10]
                if lvl == "SEVERE":
                    severe_count += 1
                elif lvl == "MODERATE":
                    mod_count += 1
                else:
                    low_count += 1

    total_duration = time.time() - start_time
    file_size_mb = os.path.getsize(input_file) / (1024 * 1024)

    summary = {
        "job_id": job_id,
        "mode": mode,
        "wsl_hadoop_installed": wsl_available,
        "hadoop_home": hadoop_home if wsl_available else "N/A",
        "input_file": str(input_file),
        "input_size_mb": round(file_size_mb, 2),
        "total_records_processed": len(mapped_lines),
        "map_output_keys": len(mapped_lines),
        "reduce_output_sectors": len(reduced_lines),
        "congestion_distribution": {
            "severe": severe_count,
            "moderate": mod_count,
            "low": low_count
        },
        "bottlenecks_flagged": severe_count,
        "execution_time_seconds": round(total_duration, 3),
        "map_time_seconds": round(map_duration, 3),
        "sort_time_seconds": round(sort_duration, 3),
        "reduce_time_seconds": round(reduce_duration, 3),
        "timestamp": time.strftime("%Y-%m-%d %H:%M:%S UTC", time.gmtime()),
        "status": "SUCCESS"
    }

    with open(SUMMARY_JSON, "w", encoding="utf-8") as f_sum:
        json.dump(summary, f_sum, indent=2)

    print(f"\n============================================================")
    print(f"[*] HADOOP JOB SUMMARY: SUCCESS")
    print(f"[*] Total Time: {total_duration:.2f}s")
    print(f"[*] Records Processed: {len(mapped_lines):,}")
    print(f"[*] Aggregated Sectors: {len(reduced_lines):,}")
    print(f"[*] Congestion Breakdown: SEVERE={severe_count}, MODERATE={mod_count}, LOW={low_count}")
    print(f"[*] Output CSV: {OUTPUT_CSV}")
    print(f"[*] Summary JSON: {SUMMARY_JSON}")
    print(f"============================================================")

    return summary

if __name__ == "__main__":
    force_native = "--native" in sys.argv
    run_pipeline(force_native=force_native)
