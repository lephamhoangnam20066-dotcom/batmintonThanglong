"use client";

import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui/primitives";

/** Leaflet cần `window` → chỉ tải ở trình duyệt, không làm nặng trang đầu. */
export const VenueMap = dynamic(() => import("./venue-map"), { ssr: false, loading: () => <Skeleton className="h-[480px] w-full" /> });
