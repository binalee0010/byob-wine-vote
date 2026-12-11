"""Z3 proof of the BYOB result ranking (B3 in docs/INVARIANTS.md).

worker/index.ts rankRows sorts the candidates by score, highest first, then walks the sorted list:
    if (n !== last) rank = i + 1; last = n;
We prove, for every list of up to MAX_N candidates with arbitrary integer scores and for EVERY order a correct sort
may return (ties in any order), that the rank given to a candidate is exactly 1 + the number of candidates with a
strictly higher score ("1224" competition ranking): ties share a rank, the best is 1, and no rank exceeds n.
Run: python3 formal/ranking.py
"""
from z3 import Int, If, And, Not, Distinct, Solver, Sum, unsat

MAX_N = 8

def prove(n):
    s = Solver()
    score = [Int(f"score_{i}") for i in range(n)]
    order = [Int(f"order_{i}") for i in range(n)]  # order[i] = index of the candidate placed i-th by the sort
    s.add(*[And(o >= 0, o < n) for o in order], Distinct(*order) if n > 1 else True)
    sel = lambda i: Sum([If(order[i] == k, score[k], 0) for k in range(n)])  # score of the i-th sorted row
    s.add(*[sel(i) >= sel(i + 1) for i in range(n - 1)])  # any order a descending sort may produce
    # The loop of rankRows.
    rank = []
    for i in range(n):
        rank.append(1 if i == 0 else If(sel(i) != sel(i - 1), i + 1, rank[i - 1]))
    higher = lambda i: Sum([If(score[k] > sel(i), 1, 0) for k in range(n)])
    claim = And([And(rank[i] == 1 + higher(i), rank[i] >= 1, rank[i] <= n) for i in range(n)])
    s.add(Not(claim))
    return s.check() == unsat

if __name__ == "__main__":
    ok = True
    for n in range(1, MAX_N + 1):
        proved = prove(n)
        ok &= proved
        print(f"{'PROVED' if proved else 'COUNTEREXAMPLE'}  B3 competition ranking for {n} candidate(s), any scores, any tie order")
    raise SystemExit(0 if ok else 1)
