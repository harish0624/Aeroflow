import pandas as pd
import numpy as np

df = pd.read_csv('aircraft-data_nov_dec.csv')
print(f"Total rows: {len(df)}")
print(f"Columns: {list(df.columns)}")
print("\nMissing values:")
print(df.isnull().sum())

print("\nNumeric stats:")
print(df[['lat', 'long', 'alt', 'mph']].describe())

df['spotted_dt'] = pd.to_datetime(df['spotted'], errors='coerce')
print(f"\nDate range: {df['spotted_dt'].min()} to {df['spotted_dt'].max()}")
print(f"Unique days: {df['spotted_dt'].dt.date.nunique()}")
print(f"Unique flights: {df['flight'].nunique()}")
print(f"Unique aircraft (tail): {df['tail_number'].nunique()}")
print(f"Top manufacturers:\n{df['manufacturer'].value_counts().head(5)}")
print(f"Top models:\n{df['model'].value_counts().head(5)}")
