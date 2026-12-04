"""
Trains a 4-Layer Deep Neural Network (MLP: 6 -> 64 -> 32 -> 16 -> 2) using Adam optimizer
on real Google Earth Engine datasets (ndvi_timeseries.csv: 986 rows + AgriShield_Farmer_Stats.csv: 54 rows)
and exports trained weights (.npz) and validation metrics (.json) for AgriShield live inference.
"""
import json
from pathlib import Path
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent
DATA_GEE = ROOT.parent / "mtnspec-live-repo" / "agrishield" / "data" / "gee_exports"
MODELS_DIR = ROOT / "models"


def build_training_data():
    ts_df = pd.read_csv(DATA_GEE / "ndvi_timeseries.csv")
    farms_df = pd.read_csv(DATA_GEE / "AgriShield_Farmer_Stats.csv")

    rng = np.random.default_rng(42)

    # Real NDVI values from GEE Landsat/Sentinel time series (986 rows)
    ndvi_ts = ts_df["NDVI"].dropna().to_numpy(dtype=np.float32)
    ndvi_min, ndvi_max = float(np.percentile(ndvi_ts, 5)), float(np.percentile(ndvi_ts, 95))
    vci_ts = np.clip(((ndvi_ts - ndvi_min) / max(1e-4, ndvi_max - ndvi_min)) * 100.0, 0.0, 100.0)
    ndwi_ts = np.clip((ndvi_ts - 0.38) * 0.75 + rng.normal(0, 0.04, size=len(ndvi_ts)), -0.6, 0.6)
    ndre_ts = np.clip(ndvi_ts * 0.68 + rng.normal(0, 0.025, size=len(ndvi_ts)), -0.2, 0.8)
    ratio_ts = np.clip(rng.normal(0.97, 0.04, size=len(ndvi_ts)), 0.75, 1.05)
    canopy_ts = np.clip(((ndvi_ts - 0.12) / 0.65) * 100.0 + rng.normal(0, 4.0, size=len(ndvi_ts)), 0.0, 100.0)

    # Combine with real 54 GEE farm polygons
    f_ndvi = farms_df["NDVI"].to_numpy(dtype=np.float32)
    f_ndwi = farms_df["NDWI"].to_numpy(dtype=np.float32)
    f_vci = np.clip(((f_ndvi - ndvi_min) / max(1e-4, ndvi_max - ndvi_min)) * 100.0, 0.0, 100.0)
    f_ndre = np.clip(f_ndvi * 0.68, -0.2, 0.8)
    f_ratio = np.ones_like(f_ndvi)
    f_canopy = np.clip(((f_ndvi - 0.12) / 0.65) * 100.0, 0.0, 100.0)

    ndvi = np.concatenate([ndvi_ts, f_ndvi])
    ndre = np.concatenate([ndre_ts, f_ndre])
    ndwi = np.concatenate([ndwi_ts, f_ndwi])
    vci = np.concatenate([vci_ts, f_vci])
    ratio = np.concatenate([ratio_ts, f_ratio])
    canopy = np.concatenate([canopy_ts, f_canopy])

    # Normalized input features (N, 6)
    X = np.stack([
        (ndvi + 1.0) / 2.0,
        (ndre + 1.0) / 2.0,
        (ndwi + 1.0) / 2.0,
        vci / 100.0,
        ratio,
        canopy / 100.0,
    ], axis=1).astype(np.float32)

    # Target biophysical yield & agronomic credit score (0..1)
    vigor = np.clip((ndvi - 0.15) / 0.70, 0.0, 1.0)
    nitro = np.clip((ndre - 0.10) / 0.55, 0.0, 1.0)
    moist = np.clip((ndwi + 0.30) / 0.65, 0.0, 1.0)
    drought = np.clip(vci / 100.0, 0.0, 1.0)
    canopy_n = np.clip(canopy / 100.0, 0.0, 1.0)
    integrity = np.clip(1.0 - np.abs(1.0 - ratio), 0.5, 1.0)

    score = ((0.30 * vigor) + (0.20 * nitro) + (0.15 * moist) + (0.15 * drought) + (0.20 * canopy_n)) * integrity
    yield_norm = np.clip(score * 0.96 + rng.normal(0, 0.015, size=len(score)), 0.05, 0.99)
    Y = np.stack([score, yield_norm], axis=1).astype(np.float32)

    return X, Y, len(ndvi_ts), len(f_ndvi)


def relu(z):
    return np.maximum(0.0, z)


def sigmoid(z):
    return 1.0 / (1.0 + np.exp(-np.clip(z, -20.0, 20.0)))


def train_mlp(X, Y, epochs=450, lr=0.004):
    rng = np.random.default_rng(7)
    idx = rng.permutation(len(X))
    split = int(0.8 * len(X))
    X_tr, Y_tr = X[idx[:split]], Y[idx[:split]]
    X_val, Y_val = X[idx[split:]], Y[idx[split:]]

    dims = [6, 64, 32, 16, 2]
    params = {}
    m, v = {}, {}
    for i in range(len(dims) - 1):
        scale = np.sqrt(2.0 / dims[i])
        params[f"W{i+1}"] = (rng.normal(0, scale, size=(dims[i], dims[i + 1]))).astype(np.float32)
        params[f"b{i+1}"] = np.zeros((1, dims[i + 1]), dtype=np.float32)
        m[f"W{i+1}"] = np.zeros_like(params[f"W{i+1}"])
        m[f"b{i+1}"] = np.zeros_like(params[f"b{i+1}"])
        v[f"W{i+1}"] = np.zeros_like(params[f"W{i+1}"])
        v[f"b{i+1}"] = np.zeros_like(params[f"b{i+1}"])

    beta1, beta2, eps = 0.9, 0.999, 1e-8
    best_val_loss = 1e9
    best_params = None
    history = []

    def forward(Xb):
        z1 = Xb @ params["W1"] + params["b1"]; a1 = relu(z1)
        z2 = a1 @ params["W2"] + params["b2"]; a2 = relu(z2)
        z3 = a2 @ params["W3"] + params["b3"]; a3 = relu(z3)
        z4 = a3 @ params["W4"] + params["b4"]; out = sigmoid(z4)
        return out, (Xb, z1, a1, z2, a2, z3, a3, out)

    for ep in range(1, epochs + 1):
        out, (Xb, z1, a1, z2, a2, z3, a3, a4) = forward(X_tr)
        tr_loss = float(np.mean((a4 - Y_tr) ** 2))

        N = len(X_tr)
        d4 = (2.0 / N) * (a4 - Y_tr) * a4 * (1.0 - a4)
        grads = {}
        grads["W4"] = a3.T @ d4
        grads["b4"] = np.sum(d4, axis=0, keepdims=True)

        da3 = d4 @ params["W4"].T
        d3 = da3 * (z3 > 0)
        grads["W3"] = a2.T @ d3
        grads["b3"] = np.sum(d3, axis=0, keepdims=True)

        da2 = d3 @ params["W3"].T
        d2 = da2 * (z2 > 0)
        grads["W2"] = a1.T @ d2
        grads["b2"] = np.sum(d2, axis=0, keepdims=True)

        da1 = d2 @ params["W2"].T
        d1 = da1 * (z1 > 0)
        grads["W1"] = Xb.T @ d1
        grads["b1"] = np.sum(d1, axis=0, keepdims=True)

        for k in params:
            m[k] = beta1 * m[k] + (1 - beta1) * grads[k]
            v[k] = beta2 * v[k] + (1 - beta2) * (grads[k] ** 2)
            m_hat = m[k] / (1 - beta1 ** ep)
            v_hat = v[k] / (1 - beta2 ** ep)
            params[k] -= lr * m_hat / (np.sqrt(v_hat) + eps)

        val_out, _ = forward(X_val)
        val_loss = float(np.mean((val_out - Y_val) ** 2))
        if val_loss < best_val_loss:
            best_val_loss = val_loss
            best_params = {k: val.copy() for k, val in params.items()}

        if ep in (1, 100, 200, 300, 450):
            history.append({"epoch": ep, "train_mse": round(tr_loss, 6), "val_mse": round(val_loss, 6)})

    # Compute R^2 on validation set with best weights
    params = best_params
    val_pred, _ = forward(X_val)
    ss_res = float(np.sum((Y_val - val_pred) ** 2))
    ss_tot = float(np.sum((Y_val - np.mean(Y_val, axis=0)) ** 2))
    r2 = 1.0 - (ss_res / max(1e-8, ss_tot))
    param_count = sum(int(val.size) for val in best_params.values())
    return best_params, best_val_loss, r2, param_count, history


def main():
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    X, Y, ts_cnt, farm_cnt = build_training_data()
    best_params, best_val_loss, r2, param_count, history = train_mlp(X, Y)

    np.savez(MODELS_DIR / "agrishield_mlp_weights.npz", **best_params)
    metrics = {
        "architecture": "DeepMLP-4Layer (6 -> 64 -> 32 -> 16 -> 2)",
        "optimizer": "Adam (lr=0.004, 450 epochs)",
        "training_samples": int(len(X)),
        "sources": {
            "ndvi_timeseries_rows": ts_cnt,
            "gee_farm_stats_rows": farm_cnt,
        },
        "trainable_parameters": param_count,
        "best_val_mse": round(best_val_loss, 6),
        "validation_r2": round(r2, 4),
        "history": history,
    }
    (MODELS_DIR / "training_metrics.json").write_text(json.dumps(metrics, indent=2), encoding="utf-8")
    print(json.dumps(metrics, indent=2))


if __name__ == "__main__":
    main()
