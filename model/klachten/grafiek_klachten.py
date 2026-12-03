import json
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
INK, INK2, GRID, SURF, BLUE, AQUA = "#191919", "#666666", "#e6e6e6", "#ffffff", "#257de0", "#00b894"
plt.rcParams.update({"font.family": "DejaVu Sans", "font.size": 11, "text.color": INK, "axes.edgecolor": GRID,
                     "axes.labelcolor": INK2, "xtick.color": INK2, "ytick.color": INK2,
                     "axes.spines.top": False, "axes.spines.right": False})
r = json.load(open("resultaten_klachten.json"))["klachten"]
NL = {"buikpijn": "Buikpijn / krampen", "gevoelige_borsten": "Gevoelige borsten", "opgeblazen": "Opgeblazen",
      "prikkelbaar": "Prikkelbaar", "rugpijn": "Rugpijn", "huid": "Huid / acne", "trek": "Veel trek",
      "somber": "Somber", "concentratie": "Moeite met focussen", "onrustig": "Onrustig", "hoofdpijn": "Hoofdpijn",
      "misselijk": "Misselijk", "nachtzweten": "Nachtzweten (getypt)", "duizelig": "Duizelig (getypt)"}
rij = sorted(((NL[k], v["C"], k in ("nachtzweten", "duizelig")) for k, v in r.items()), key=lambda x: x[1])
fig, ax = plt.subplots(figsize=(8.5, 5.6), dpi=160)
y = range(len(rij))
ax.barh(list(y), [v - 0.5 for _, v, _ in rij], left=0.5, height=0.62,
        color=[AQUA if n else BLUE for _, _, n in rij], edgecolor=SURF, linewidth=2)
for i, (_, v, _) in enumerate(rij):
    ax.text(v + 0.006, i, f"{v:.2f}".replace(".", ","), va="center", fontsize=9.5, color=INK)
ax.set_yticks(list(y), [n for n, _, _ in rij])
ax.axvline(0.5, color=INK2, lw=1, ls=(0, (3, 3)))
ax.text(0.502, len(rij) - 0.4, "0,5 = gokken", color=INK2, fontsize=9, va="bottom")
ax.set_xlim(0.45, 0.92); ax.set_xlabel("AUC: hoe goed het model klachtdagen van klachtvrije dagen onderscheidt")
ax.grid(axis="x", color=GRID, lw=0.8); ax.set_axisbelow(True)
ax.set_title("Welke klacht kan Luna voorspellen? (kalender + temperatuur + getypte tekst)", loc="left", fontsize=12, color=INK)
from matplotlib.patches import Patch
ax.legend(handles=[Patch(color=BLUE, label="Klacht uit de app-lijst"), Patch(color=AQUA, label="Nieuwe optie, geleerd uit getypte tekst")],
          frameon=False, loc="lower right", fontsize=9.5)
fig.text(0.01, 0.01, "Nep-data: 40 gebruikers × 8 cycli; voorspeld voor de volgende cyclus. 1,0 = perfect.", color=INK2, fontsize=9)
fig.tight_layout(rect=(0, 0.03, 1, 1)); fig.savefig("grafiek_klachten.png", facecolor=SURF)
