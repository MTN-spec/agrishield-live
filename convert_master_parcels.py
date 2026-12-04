"""
Converts F:\\Datasets\\Farm Data - Land Parcels\\Land_Parcels\\Land Parcels\\Boundaries - Tobbacco Master UID.shp
into compact WGS84 GeoJSON for PostGIS ingestion and AgriShield web visualization.
"""
from pathlib import Path
import geopandas as gpd

SHP_PATH = Path(r"F:\Datasets\Farm Data - Land Parcels\Land_Parcels\Land Parcels\Boundaries - Tobbacco Master UID.shp")
OUT_PATH = Path(__file__).resolve().parent / "data" / "land_parcels_master.geojson"


def main():
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    gdf = gpd.read_file(SHP_PATH)
    if gdf.crs and gdf.crs.to_epsg() != 4326:
        gdf = gdf.to_crs(epsg=4326)

    # Simplify sub-meter jitter (~1.1m) to keep web GeoJSON crisp and lightweight
    gdf["geometry"] = gdf["geometry"].simplify(0.00001, preserve_topology=True)

    gdf.to_file(OUT_PATH, driver="GeoJSON")
    js_path = OUT_PATH.with_suffix(".js")
    js_path.write_text("window.AGRISHIELD_MASTER_PARCELS = " + OUT_PATH.read_text(encoding="utf-8") + ";\n", encoding="utf-8")
    size_mb = OUT_PATH.stat().st_size / (1024 * 1024)
    print(f"Exported {len(gdf)} land parcels to {OUT_PATH} and {js_path.name} ({size_mb:.2f} MB)")
    print(f"Bounds: {gdf.total_bounds}")


if __name__ == "__main__":
    main()
