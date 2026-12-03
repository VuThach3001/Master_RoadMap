"""Recreate locked test predictions and export a readable report figure.

No retuning or dataset regeneration. Selection comes from the existing
validation_search.csv; MAE/R2 must match the notebook before outputs are saved.
"""
from pathlib import Path
import json
import sys

WORK = Path(__file__).resolve().parent


import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from sklearn.compose import TransformedTargetRegressor
from sklearn.ensemble import RandomForestRegressor
from sklearn.metrics import mean_absolute_error, r2_score
from sklearn.model_selection import train_test_split
from sklearn.multioutput import MultiOutputRegressor
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.svm import SVR

RESULTS = WORK / "ket_qua_mo_phong"
FEATURES = ["Kp_Vs_rad", "Ki_V_rad"]
TARGETS = ["IAE_rad", "E_loss_J", "peak_voltage_V", "peak_current_A", "tail_error_rad_s"]
FAMILIES = ["Random Forest", "SVR"]
CONFIG = json.loads((RESULTS / "summary.json").read_text(encoding="utf-8"))["config"]

# Round-trip parsing preserves the original floating-point inputs and responses.
dataset = pd.read_csv(RESULTS / "dataset.csv", float_precision="round_trip")
validation = pd.read_csv(RESULTS / "validation_search.csv", float_precision="round_trip")
expected = pd.read_csv(RESULTS / "metrics.csv", float_precision="round_trip")
X = dataset[FEATURES].to_numpy()
Y = dataset[TARGETS].to_numpy()

# Recreate the original row order, not merely the same members of each split.
all_ids = np.arange(len(dataset))
train_ids, remaining_ids = train_test_split(
    all_ids, train_size=CONFIG["train_fraction"], random_state=CONFIG["seed"]
)
validation_share = CONFIG["validation_fraction"] / (CONFIG["validation_fraction"] + CONFIG["test_fraction"])
val_ids, test_ids = train_test_split(
    remaining_ids, train_size=validation_share, random_state=CONFIG["seed"]
)
assert (len(train_ids), len(val_ids), len(test_ids)) == (420, 90, 90)
for ids, label in [(train_ids, "train"), (val_ids, "validation"), (test_ids, "test")]:
    assert dataset.loc[ids, "split"].eq(label).all()

predictions = {}
selected = {}
max_difference = 0.0
for family in FAMILIES:
    rows = validation[validation["model"] == family]
    best = rows.loc[rows["validation_scaled_MAE"].idxmin()]
    params = json.loads(best["parameters"])
    selected[family] = params
    if family == "Random Forest":
        regressor = RandomForestRegressor(**params)
    else:
        regressor = make_pipeline(StandardScaler(), MultiOutputRegressor(SVR(**params)))
    model = TransformedTargetRegressor(regressor=regressor, transformer=StandardScaler())
    model.fit(X[train_ids], Y[train_ids])
    pred = model.predict(X[test_ids])
    predictions[family] = pred
    for j, target in enumerate(TARGETS):
        reference = expected[(expected["model"] == family) & (expected["target"] == target)].iloc[0]
        for key, actual in [
            ("MAE", mean_absolute_error(Y[test_ids, j], pred[:, j])),
            ("R2", r2_score(Y[test_ids, j], pred[:, j])),
        ]:
            difference = abs(float(actual) - float(reference[key]))
            max_difference = max(max_difference, difference)
            assert difference <= 1e-10, (family, target, key, actual, reference[key], difference)

# The exported table contains all five targets, even though the report image
# focuses on the two objectives to retain readable axes in a portrait report.
export = dataset.loc[test_ids, FEATURES + ["feasible"]].copy()
export.insert(0, "dataset_row_id", test_ids)
for j, target in enumerate(TARGETS):
    export[f"physics_{target}"] = Y[test_ids, j]
    export[f"RF_prediction_{target}"] = predictions["Random Forest"][:, j]
    export[f"SVR_prediction_{target}"] = predictions["SVR"][:, j]

plt.rcParams.update({
    "font.family": "DejaVu Sans", "font.size": 12,
    "axes.titlesize": 13, "axes.labelsize": 13,
    "xtick.labelsize": 11, "ytick.labelsize": 11,
    "axes.spines.top": False, "axes.spines.right": False,
})
fig, axes = plt.subplots(2, 2, figsize=(10, 6.6), layout="constrained")
colors = {"Random Forest": "#24648F", "SVR": "#117C70"}
labels = [("IAE", "rad"), ("Copper loss", "J")]
for col, (name, unit) in enumerate(labels):
    values = np.concatenate([Y[test_ids, col]] + [predictions[f][:, col] for f in FAMILIES])
    span = float(values.max() - values.min())
    margin = 0.055 * span
    low, high = float(values.min() - margin), float(values.max() + margin)
    for row, family in enumerate(FAMILIES):
        ax = axes[row, col]
        ax.scatter(Y[test_ids, col], predictions[family][:, col], s=28,
                   alpha=0.78, color=colors[family], edgecolors="white", linewidths=0.3)
        ax.plot([low, high], [low, high], "--", color="#B65D2B", linewidth=1.4, label="y = x")
        ax.set(xlim=(low, high), ylim=(low, high),
               xlabel=f"Physics ({unit})", ylabel=f"Prediction ({unit})",
               title=f"{family}: {name}")
        ax.grid(alpha=0.2)
        reference = expected[(expected["model"] == family) & (expected["target"] == TARGETS[col])].iloc[0]
        ax.text(0.045, 0.94, f"MAE = {reference['MAE']:.4f} {unit}\nR² = {reference['R2']:.4f}",
                transform=ax.transAxes, ha="left", va="top", fontsize=11,
                bbox={"facecolor": "white", "edgecolor": "none", "alpha": 0.88, "pad": 2.5})
        ax.legend(loc="lower right", frameon=False, fontsize=10)
fig.suptitle("Test predictions on 90 shared designs", fontsize=14)

export.to_csv(RESULTS / "test_predictions.csv", index=False)
fig.savefig(RESULTS / "08_objective_predictions.png", dpi=300, facecolor="white")
plt.close(fig)
print("PASS: all ten MAE/R2 pairs match locked metrics within 1e-10")
print("Maximum metric difference:", max_difference)
print("Selected validation parameters:", json.dumps(selected))
print("Rows exported:", len(export))
print(RESULTS / "08_objective_predictions.png")
