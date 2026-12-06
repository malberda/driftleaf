"""Pick chess puzzles for Play from the Lichess puzzle database (CC0).

Usage:  python scripts/fetch_chess.py        (needs: pip install zstandard)

Downloads database.lichess.org/lichess_db_puzzle.csv.zst (~300 MB, cached in
.cache/chess/), streams through its ~5 million puzzles and keeps a spread of
well-tested ones: popular with players, rating settled, at most 8 moves.
PER_BUCKET puzzles from each 200-point rating band, 400-2800.

Output: data/chess-puzzles.json — [[id, fen, moves, rating, themes], ...]
  fen    the position BEFORE the opponent's move that sets up the puzzle
  moves  UCI moves: the opponent's move, then the solution (player, reply, player, ...)
"""
import csv
import io
import json
import random
import urllib.request
from pathlib import Path

import zstandard

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / ".cache" / "chess"
SRC = "https://database.lichess.org/lichess_db_puzzle.csv.zst"
PER_BUCKET = 300
KEEP_THEMES = {
    "mateIn1", "mateIn2", "mateIn3", "mateIn4", "fork", "pin", "skewer", "sacrifice", "discoveredAttack",
    "doubleCheck", "hangingPiece", "trappedPiece", "deflection", "attraction", "interference", "clearance",
    "xRayAttack", "zugzwang", "promotion", "underPromotion", "enPassant", "castling", "backRankMate",
    "smotheredMate", "endgame", "middlegame", "opening", "quietMove", "defensiveMove", "advancedPawn",
    "kingsideAttack", "queensideAttack", "capturingDefender", "exposedKing", "intermezzo",
}


def main():
    f = CACHE / "lichess_db_puzzle.csv.zst"
    if not f.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        print("downloading", SRC)
        req = urllib.request.Request(SRC, headers={"User-Agent": "driftleaf-builder/1.0"})
        with urllib.request.urlopen(req) as r, open(f, "wb") as out:
            while chunk := r.read(1 << 20):
                out.write(chunk)

    rnd = random.Random(42)
    buckets = {b: [] for b in range(400, 2800, 200)}
    seen = {b: 0 for b in buckets}
    n = 0
    with open(f, "rb") as fh:
        reader = io.TextIOWrapper(zstandard.ZstdDecompressor().stream_reader(fh), encoding="utf-8")
        for row in csv.DictReader(reader):
            n += 1
            if n % 1_000_000 == 0:
                print(f"   {n:,} puzzles read")
            try:
                rating, dev = int(row["Rating"]), int(row["RatingDeviation"])
                pop, plays = int(row["Popularity"]), int(row["NbPlays"])
            except ValueError:
                continue
            moves = row["Moves"].split()
            if dev > 90 or pop < 85 or plays < 500 or len(moves) > 8 or len(moves) < 2:
                continue
            b = min(max(rating // 200 * 200, 400), 2600)
            seen[b] += 1                              # reservoir sample per band
            item = [row["PuzzleId"], row["FEN"], row["Moves"], rating,
                    " ".join(t for t in row["Themes"].split() if t in KEEP_THEMES)]
            if len(buckets[b]) < PER_BUCKET:
                buckets[b].append(item)
            else:
                j = rnd.randrange(seen[b])
                if j < PER_BUCKET:
                    buckets[b][j] = item
    puzzles = sorted((p for b in buckets.values() for p in b), key=lambda p: p[3])
    out = ROOT / "data" / "chess-puzzles.json"
    out.write_text(json.dumps(puzzles, separators=(",", ":")), encoding="utf-8")
    print(f"read {n:,}; kept {len(puzzles)} puzzles "
          + ", ".join(f"{b}:{len(v)}" for b, v in buckets.items()) + f"; {out.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
