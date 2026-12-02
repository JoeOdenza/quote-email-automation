"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

// The part of the photo that's kept, in the photo's own pixels (after its
// orientation tag is applied, as both the browser and the server do).
export type CropRect = { x: number; y: number; width: number; height: number };

const MAX_ZOOM = 4;

type Props = {
    bitmap: ImageBitmap;
    // The shape the picture shows at in the email.
    width: number;
    height: number;
    onChange: (crop: CropRect) => void;
};

// The crop for a zoom level and centre point, kept inside the photo.
function cropFor(bitmap: ImageBitmap, width: number, height: number, zoom: number, cx: number, cy: number): CropRect {
    const cover = Math.max(width / bitmap.width, height / bitmap.height);
    const cw = Math.min(bitmap.width, width / (cover * zoom));
    const ch = Math.min(bitmap.height, height / (cover * zoom));
    const x = Math.min(Math.max(cx - cw / 2, 0), bitmap.width - cw);
    const y = Math.min(Math.max(cy - ch / 2, 0), bitmap.height - ch);
    return { x, y, width: cw, height: ch };
}

// Shows the picture in its final shape and lets the agent drag it (or use
// the arrow keys) to choose what's in frame, and zoom in. What's shown is
// exactly what's saved: the server crops the same rectangle.
export function CropEditor({ bitmap, width, height, onChange }: Props) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const [zoom, setZoom] = useState(1);
    const [centre, setCentre] = useState({ x: bitmap.width / 2, y: bitmap.height / 2 });
    const drag = useRef<{ pointer: number; x: number; y: number; centre: { x: number; y: number } } | null>(null);
    const crop = cropFor(bitmap, width, height, zoom, centre.x, centre.y);

    // Redraw on every change; report the crop once a drag or zoom settles, as
    // it rebuilds the email preview.
    useEffect(() => {
        canvas.current?.getContext("2d")?.drawImage(bitmap, crop.x, crop.y, crop.width, crop.height, 0, 0, width, height);
    }, [bitmap, crop.x, crop.y, crop.width, crop.height, width, height]);
    const settled = useRef(onChange);
    useEffect(() => {
        settled.current = onChange;
    });
    useEffect(() => {
        const timer = setTimeout(() => settled.current(crop), 150);
        return () => clearTimeout(timer);
    }, [crop.x, crop.y, crop.width, crop.height]); // eslint-disable-line react-hooks/exhaustive-deps -- crop is rebuilt each render

    // Photo pixels per pixel of the box on screen, so the photo follows the pointer.
    const scale = () => crop.width / (canvas.current?.getBoundingClientRect().width || width);

    // Clamped to the photo, so a drag past the edge doesn't build up slack.
    const clampCentre = (x: number, y: number) => {
        const c = cropFor(bitmap, width, height, zoom, x, y);
        return { x: c.x + c.width / 2, y: c.y + c.height / 2 };
    };

    function onPointerDown(event: PointerEvent<HTMLCanvasElement>) {
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, centre: clampCentre(centre.x, centre.y) };
    }
    function onPointerMove(event: PointerEvent<HTMLCanvasElement>) {
        const d = drag.current;
        if (!d || d.pointer !== event.pointerId) return;
        const s = scale();
        // Dragging the photo right shows more of its left side.
        setCentre(clampCentre(d.centre.x - (event.clientX - d.x) * s, d.centre.y - (event.clientY - d.y) * s));
    }
    function onPointerUp() {
        drag.current = null;
    }
    function onKeyDown(event: KeyboardEvent<HTMLCanvasElement>) {
        const step = 10 * scale();
        const moves: Record<string, [number, number]> = {
            ArrowLeft: [step, 0],
            ArrowRight: [-step, 0],
            ArrowUp: [0, step],
            ArrowDown: [0, -step],
        };
        const move = moves[event.key];
        if (!move) return;
        event.preventDefault();
        setCentre((c) => clampCentre(c.x + move[0], c.y + move[1]));
    }

    return (
        <div className="flex flex-col gap-2">
            <canvas
                ref={canvas}
                width={width}
                height={height}
                tabIndex={0}
                role="img"
                aria-label="Picture crop. Drag, or use the arrow keys, to move the picture."
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
                onKeyDown={onKeyDown}
                style={{ aspectRatio: `${width} / ${height}` }}
                className="w-full cursor-grab touch-none rounded-md border border-zinc-200 bg-zinc-100 focus:outline-none focus:ring-2 focus:ring-[#0045a5]/40 active:cursor-grabbing"
            />
            <div className="flex items-center gap-3 text-xs text-zinc-500">
                <span className="shrink-0">Drag to move</span>
                <label className="ml-auto flex items-center gap-2">
                    Zoom
                    <input
                        type="range"
                        min={1}
                        max={MAX_ZOOM}
                        step={0.05}
                        value={zoom}
                        onChange={(e) => setZoom(Number(e.target.value))}
                        className="w-32 accent-[#0045a5]"
                    />
                </label>
                <button
                    type="button"
                    onClick={() => {
                        setZoom(1);
                        setCentre({ x: bitmap.width / 2, y: bitmap.height / 2 });
                    }}
                    className="font-medium text-[#0045a5] hover:underline"
                >
                    Reset
                </button>
            </div>
        </div>
    );
}

// The crop as a form value, "x,y,width,height" in whole pixels.
export const cropValue = (crop: CropRect) =>
    [crop.x, crop.y, crop.width, crop.height].map((n) => Math.round(n)).join(",");

// The cropped picture at its email size, for the email preview.
export function croppedDataUrl(bitmap: ImageBitmap, crop: CropRect, width: number, height: number): string {
    const out = document.createElement("canvas");
    out.width = width;
    out.height = height;
    out.getContext("2d")!.drawImage(bitmap, crop.x, crop.y, crop.width, crop.height, 0, 0, width, height);
    return out.toDataURL("image/jpeg", 0.85);
}
