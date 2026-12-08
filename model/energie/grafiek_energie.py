import json, matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from pathlib import Path
H = Path(__file__).parent
r = json.loads((H / "resultaten_energie.json").read_text())["let_op_dagen"]
namen = {"B": "Alleen\nonderzoek", "F": "Onderzoek →\njouw patroon", "D": "Alleen jouw\npatroon", "E": "Jouw patroon +\nnachtsensor*"}
keys = ["B", "F", "D", "E"]
a = [r[k]["op_tijd_gewaarschuwd"] for k in keys]; b = [r[k]["waarschuwing_klopte"] for k in keys]
w = [r[k]["waarschuwingen_per_week"] for k in keys]
fig, ax = plt.subplots(figsize=(8, 4.4), dpi=160)
x = range(len(keys)); bw = 0.36
c1, c2 = "#9C8BCB", "#E07A5F"
b1 = ax.bar([i - bw/2 - .01 for i in x], a, bw, color=c1, label="Zware dagen op tijd gewaarschuwd", zorder=2)
b2 = ax.bar([i + bw/2 + .01 for i in x], b, bw, color=c2, label="Waarschuwing klopte", zorder=2)
for bars in (b1, b2):
    for bar in bars:
        ax.text(bar.get_x() + bar.get_width()/2, bar.get_height() + 1.5, f"{bar.get_height():.0f}%", ha="center", fontsize=9, color="#2B2633")
ax.set_xticks(list(x)); ax.set_xticklabels([f"{namen[k]}\n({wk} per week)" for k, wk in zip(keys, w)], fontsize=9, color="#2B2633")
ax.set_ylim(0, 105); ax.set_ylabel("%", color="#7A7280")
ax.yaxis.grid(True, color="#ECE5DC", zorder=0); ax.set_axisbelow(True)
for s in ["top", "right", "left"]: ax.spines[s].set_visible(False)
ax.spines["bottom"].set_color("#ECE5DC"); ax.tick_params(axis="y", colors="#7A7280", length=0)
ax.legend(frameon=False, fontsize=9, loc="upper right", ncol=2, bbox_to_anchor=(1, 1.12))
ax.set_title("Energie-voorspelling op nep-data: 'let op'-dagen vóór de menstruatie", fontsize=11, loc="left", color="#2B2633", pad=26)
fig.text(0.01, 0.005, "* ideale nachtsensor: Luna weet precies wanneer de menstruatie begint. 40 nep-gebruikers, 9.915 voorspellingen.", fontsize=7.5, color="#7A7280")
fig.tight_layout(); fig.savefig(H / "grafiek_energie.png")
