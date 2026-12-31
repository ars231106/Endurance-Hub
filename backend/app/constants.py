"""Tuning for the threshold-pace estimate. Per-sport values live in domain/sports.py."""

# A session at least this long, past its sport's minimum distance, counts directly.
THRESHOLD_MIN_MINUTES = 15

# Only recent sessions count toward the estimate. Without a window, a
# personal best from a year ago would keep the threshold optimistic
# forever, so every session after a break would be scored as too easy.
THRESHOLD_LOOKBACK_DAYS = 90

# Shorter efforts still say something about fitness, so they're used as a
# second-choice estimate rather than being thrown away - otherwise a
# beginner whose longest run is 2 km would never get a personal number.
THRESHOLD_SHORT_MIN_MINUTES = 8

# Riegel (1981): performance times scale with distance by a power law.
# Rearranged for pace, a shorter effort implies a slightly slower pace
# over the ~60 minutes that threshold represents. A 20-minute effort
# implies roughly 7% slower; a 10-minute effort roughly 11%.
THRESHOLD_TARGET_MINUTES = 60
RIEGEL_EXPONENT = 0.06
# Ceiling so a very short, very fast effort can't produce a wild estimate.
RIEGEL_MAX_FACTOR = 1.15
