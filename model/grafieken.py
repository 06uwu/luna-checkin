"""Grafieken bij het Luna-voorspelmodel (nep-data)."""
import json
import numpy as np
import pandas as pd
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

INK, INK2, GRID, SURF = "#191919", "#666666", "#e6e6e6", "#ffffff"
BLUE, ORANGE = "#257de0", "#f47230"     # categorische slots 1 en 2
BAND = "#f1d9dc"                        # neutrale band voor menstruatiedagen
plt.rcParams.update({"font.family": "DejaVu Sans", "font.size": 11, "text.color": INK,
                     "axes.edgecolor": GRID, "axes.labelcolor": INK2, "xtick.color": INK2,
                     "ytick.color": INK2, "axes.spines.top": False, "axes.spines.right": False})

wa = pd.read_csv("waarheid.csv", parse_dates=["menstruatie_start", "ovulatie"])
wd = pd.read_csv("wearable_data.csv"); wd["date"] = pd.to_datetime(wd.measured_at.str[:10])
r = json.load(open("resultaten.json"))

# ---------- 1. temperatuurcurve van één nep-vrouw ----------
def contrast(u):
    """Hoe duidelijk is de stijging in de eerste 3 cycli (luteaal - folliculair gemiddelde)?"""
    ww = wa[wa.user_id == u].sort_values("menstruatie_start").head(3)
    if not ww.temperatuurstijging.all(): return -1
    t = wd[wd.user_id == u].set_index("date").value
    d = []
    for _, c in ww.iterrows():
        f = t[(t.index >= c.menstruatie_start) & (t.index < c.ovulatie)].mean()
        l = t[(t.index > c.ovulatie + pd.Timedelta(days=2)) & (t.index < c.menstruatie_start + pd.Timedelta(days=int(c.cycluslengte) - 2))].mean()
        d.append(l - f)
    return min(d)
def dekking(u):
    ww = wa[wa.user_id == u].sort_values("menstruatie_start").head(3)
    dagen = int(ww.cycluslengte.sum())
    t = wd[(wd.user_id == u) & wd.date.between(ww.menstruatie_start.iloc[0], ww.menstruatie_start.iloc[0] + pd.Timedelta(days=dagen))]
    return len(t) / dagen
uid = max(wa.user_id.unique(), key=lambda u: contrast(u) + (0.5 * dekking(u) if contrast(u) > 0 else 0))
w = wa[wa.user_id == uid].sort_values("menstruatie_start").head(3)
t0, t1 = w.menstruatie_start.iloc[0], w.menstruatie_start.iloc[-1] + pd.Timedelta(days=int(w.cycluslengte.iloc[-1]) - 1)
x = wd[(wd.user_id == uid) & wd.date.between(t0, t1)].sort_values("date").set_index("date").value
x = x.reindex(pd.date_range(t0, t1))   # gemiste nachten worden NaN -> lijn onderbroken
TOP = float(np.nanmax(x.values)) + 0.22
BOTTOM = float(np.nanmin(x.values)) - 0.1
fig, ax = plt.subplots(figsize=(10, 4.2), dpi=160)
for i, (_, c) in enumerate(w.iterrows()):
    ax.axvspan(c.menstruatie_start, c.menstruatie_start + pd.Timedelta(days=5), color=BAND, lw=0, zorder=0)
    ax.axvline(c.ovulatie, color=INK2, lw=1, ls=(0, (3, 3)), zorder=1)
    if i == 0:
        ax.text(c.ovulatie, TOP - 0.03, " echte ovulatie", color=INK2, fontsize=9, va="top")
        ax.text(c.menstruatie_start + pd.Timedelta(days=2.5), TOP - 0.03, "menstruatie", color=INK2, fontsize=9, ha="center", va="top")
ax.plot(x.index, x.values, color=BLUE, lw=2, zorder=2)
ax.scatter(x.index, x.values, s=14, color=BLUE, edgecolor=SURF, linewidth=1.2, zorder=3)
ax.axhline(0, color=GRID, lw=1, zorder=0)
ax.set_ylim(BOTTOM, TOP)
ax.set_ylabel("polstemperatuur t.o.v. eigen basislijn (°C)")
ax.set_title("Nep-data: nachtelijke polstemperatuur van één gebruiker over 3 cycli", loc="left", fontsize=12, color=INK)
ax.grid(axis="y", color=GRID, lw=0.8); ax.set_axisbelow(True)
fig.text(0.01, 0.01, "Na de ovulatie stijgt de temperatuur 0,2–0,5 °C. Gaten = nachten zonder Watch. "
         "Losse pieken = uitschieters (ziek, alcohol, warme kamer).", color=INK2, fontsize=9)
fig.tight_layout(rect=(0, 0.04, 1, 1)); fig.savefig("grafiek_temperatuurcurve.png", facecolor=SURF); plt.close(fig)

# ---------- 2. gemiddelde fout per profiel ----------
m = r["menstruatie"]["7_dagen_vooraf"]
groepen = [("regelmatig", "Regelmatige\ncyclus"), ("wisselend", "Wisselende\ncyclus"), ("onregelmatig", "Onregelmatige\ncyclus")]
kal = [m["per_profiel"][g]["kalender"] for g, _ in groepen]
tmp = [m["per_profiel"][g]["temperatuur"] for g, _ in groepen]
n = [m["per_profiel"][g]["cycli"] for g, _ in groepen]
fig, ax = plt.subplots(figsize=(8, 4.4), dpi=160)
xx = np.arange(len(groepen)); bw = 0.34
b1 = ax.bar(xx - bw / 2 - 0.01, kal, bw, color=ORANGE, label="Alleen kalender", edgecolor=SURF, linewidth=2)
b2 = ax.bar(xx + bw / 2 + 0.01, tmp, bw, color=BLUE, label="Kalender + nachttemperatuur", edgecolor=SURF, linewidth=2)
for bars in (b1, b2):
    for b in bars:
        ax.text(b.get_x() + b.get_width() / 2, b.get_height() + 0.08, f"{b.get_height():.1f}".replace(".", ","),
                ha="center", va="bottom", fontsize=10, color=INK)
ax.set_xticks(xx, [f"{l}\n({k} cycli)" for (_, l), k in zip(groepen, n)])
ax.set_ylabel("gemiddelde fout (dagen)")
ax.set_title("Volgende menstruatie voorspellen, 7 dagen van tevoren", loc="left", fontsize=12, color=INK)
ax.grid(axis="y", color=GRID, lw=0.8); ax.set_axisbelow(True)
ax.legend(frameon=False, loc="upper left")
ax.set_ylim(0, max(kal) * 1.25)
fig.text(0.01, 0.01, "Nep-data: 40 gebruikers × 8 cycli. Lager = beter.", color=INK2, fontsize=9)
fig.tight_layout(rect=(0, 0.04, 1, 1)); fig.savefig("grafiek_fout_per_profiel.png", facecolor=SURF); plt.close(fig)
print("klaar")
