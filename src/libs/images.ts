import "server-only";
import sharp from "sharp";
import { ICON_SIZE } from "./incentives";
import { themeImageSize, type ThemeImageSlot } from "./themes";

// Uploaded images are reshaped here, on the server, because email clients
// like Outlook ignore CSS cropping: each image has to arrive at exactly the
// size and shape it's shown at. Each function returns null if the file isn't
// a readable image.

// The part of a photo to keep, in its pixels after its orientation tag is
// applied: what the agent framed in the theme editor.
export type Crop = { x: number; y: number; width: number; height: number };

// Reads the theme editor's "x,y,width,height" crop, or null if there's none
// or it isn't four whole numbers.
export function parseCrop(value: FormDataEntryValue | null): Crop | null {
    if (typeof value !== "string" || !/^\d+,\d+,\d+,\d+$/.test(value)) return null;
    const [x, y, width, height] = value.split(",").map(Number);
    return width > 0 && height > 0 ? { x, y, width, height } : null;
}

// Turns an uploaded photo into a JPEG for one of a theme's pictures, at that
// picture's shape and twice its size in the email (e.g. 1440 × 400 for the
// 720 × 200 banner). It's cut to the part the agent framed in the editor;
// without one (or if it doesn't fit the photo, e.g. from an older page) it
// keeps the most eye-catching part in frame. That keeps each one around
// 100–200KB, so the email stays well under Outlook's size limit.
export async function prepareThemeImage(file: File, slot: ThemeImageSlot, crop: Crop | null): Promise<Buffer | null> {
    const { width, height } = themeImageSize(slot);
    try {
        // The orientation tag is applied first, in its own pass, so the crop
        // is in the same pixels the browser showed.
        const upright = await sharp(Buffer.from(await file.arrayBuffer())).rotate().toBuffer({ resolveWithObject: true });
        const image = sharp(upright.data);
        const { width: w, height: h } = upright.info;
        // Rounding in the browser can leave a pixel over the edge.
        const fitted = crop && {
            left: Math.min(crop.x, w - 1),
            top: Math.min(crop.y, h - 1),
            width: Math.min(crop.width, w - Math.min(crop.x, w - 1)),
            height: Math.min(crop.height, h - Math.min(crop.y, h - 1)),
        };
        if (fitted && fitted.width > 0 && fitted.height > 0) image.extract(fitted);
        return await image
            .resize(width * 2, height * 2, { fit: "cover", position: fitted ? "centre" : "attention" })
            .flatten({ background: "#ffffff" }) // JPEG has no transparency
            .jpeg({ quality: 80, mozjpeg: true })
            .toBuffer();
    } catch {
        return null;
    }
}

// Turns an uploaded image into a square PNG incentive icon. It's cropped from
// the centre, the same way the editor's preview crops it. PNG keeps any
// transparency, and Outlook can't show SVG or WebP.
export async function prepareIcon(file: File): Promise<Buffer | null> {
    try {
        return await sharp(Buffer.from(await file.arrayBuffer()))
            .rotate()
            .resize(ICON_SIZE, ICON_SIZE, { fit: "cover", position: "centre" })
            .png({ compressionLevel: 9 })
            .toBuffer();
    } catch {
        return null;
    }
}
