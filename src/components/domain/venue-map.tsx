"use client";

import * as React from "react";
import Link from "next/link";
import { MapContainer, Marker, Popup, TileLayer, useMap } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { formatVND } from "@/lib/money";
import type { VenueCardData } from "@/lib/types";

/** Marker dạng HTML (không phụ thuộc file ảnh mặc định của Leaflet vốn hay vỡ khi bundle). */
const icon = (label: string, active: boolean) =>
  L.divIcon({
    className: "",
    html: `<div style="transform:translate(-50%,-100%);background:${active ? "#0b2545" : "#15803d"};color:#fff;font:700 12px system-ui;padding:4px 8px;border-radius:999px;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,.35);border:2px solid #fff">${label}</div>`,
    iconSize: [0, 0],
  });

function FitBounds({ venues }: { venues: VenueCardData[] }) {
  const map = useMap();
  React.useEffect(() => {
    if (venues.length === 0) return;
    // animate:false — hoạt ảnh đang chạy mà người dùng chuyển trang (map bị gỡ) làm Leaflet ném lỗi `_leaflet_pos`
    if (venues.length === 1) return void map.setView([venues[0]!.latitude, venues[0]!.longitude], 15, { animate: false });
    map.fitBounds(L.latLngBounds(venues.map((v) => [v.latitude, v.longitude] as [number, number])), { padding: [40, 40], maxZoom: 15, animate: false });
  }, [venues, map]);
  return null;
}

/** Bản đồ OpenStreetMap. Tile lấy từ máy chủ OSM công cộng (có giới hạn sử dụng) — production nên dùng nhà cung cấp tile riêng. */
export default function VenueMap({ venues, height = 480, activeId, singleMarkerLabel }: { venues: VenueCardData[]; height?: number | string; activeId?: string; singleMarkerLabel?: string }) {
  const center: [number, number] = venues[0] ? [venues[0].latitude, venues[0].longitude] : [21.0285, 105.8542];
  return (
    <div style={{ height }} className="overflow-hidden rounded-lg border" role="region" aria-label="Bản đồ sân cầu lông">
      <MapContainer center={center} zoom={13} scrollWheelZoom style={{ height: "100%", width: "100%" }}>
        <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" />
        <FitBounds venues={venues} />
        {venues.map((v) => (
          <Marker key={v.id} position={[v.latitude, v.longitude]} icon={icon(singleMarkerLabel ?? (v.minPricePerHour ? `${Math.round(v.minPricePerHour / 1000)}k` : v.name.slice(0, 12)), v.id === activeId)}>
            <Popup>
              <div className="min-w-44 space-y-1">
                <p className="font-semibold">{v.name}</p>
                <p className="text-xs">{v.address}, {v.district}</p>
                <p className="text-xs">★ {v.ratingAvg > 0 ? v.ratingAvg.toFixed(1) : "Mới"} · {v.minPricePerHour ? `từ ${formatVND(v.minPricePerHour)}/giờ` : ""}</p>
                <Link href={`/venues/${v.slug}`} className="text-sm font-semibold text-green-700 underline">Xem chi tiết →</Link>
              </div>
            </Popup>
          </Marker>
        ))}
      </MapContainer>
    </div>
  );
}
