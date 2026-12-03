# Renders pages of the owner's sales kit (a PDF of full-page images) to PNG files for scripts/media/real-gallery.ts,
# which re-encodes them for the web. PyMuPDF (`pip install pymupdf`). Run with -I so nothing next to the PDF is
# imported:
#   python -I scripts/media/real-gallery.py <kit.pdf> <out-dir> <page>:<mode>:<name> ...
# Modes:
#   photo  the page's main picture (its largest image other than the full-page background), clipped to the page, at
#          the picture's own resolution: the render or amenity photo without the page's caption band
#   page   the whole page, 2048 px wide: the floor plans with their unit key and the caption that gives the area
import sys

import pymupdf

PAGE_WIDTH_PX = 2048


def main_picture_rect(page: pymupdf.Page) -> tuple[pymupdf.Rect, int]:
    """The rectangle and pixel width of the page's main picture (not the full-page background template)."""
    page_area = page.rect.width * page.rect.height
    best: tuple[float, pymupdf.Rect, int] | None = None
    for info in page.get_images(full=True):
        xref, width = info[0], info[2]
        for rect in page.get_image_rects(xref):
            # The kit's background template covers (almost) the whole page.
            if rect.width * rect.height >= 0.95 * page_area and rect.y0 <= 3 and rect.height >= page.rect.height - 6:
                continue
            area = rect.width * rect.height
            if best is None or area > best[0]:
                best = (area, rect, width)
    if best is None:
        raise SystemExit(f"page {page.number + 1}: no picture besides the background")
    return best[1], best[2]


def render(doc: pymupdf.Document, number: int, mode: str, out: str) -> None:
    page = doc[number - 1]
    if mode == "photo":
        rect, width = main_picture_rect(page)
        zoom = width / rect.width
        clip = rect & page.rect
        pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), clip=clip, alpha=False, colorspace=pymupdf.csRGB)
    elif mode == "page":
        zoom = PAGE_WIDTH_PX / page.rect.width
        pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), alpha=False, colorspace=pymupdf.csRGB)
    else:
        raise SystemExit(f"unknown mode {mode}")
    pix.save(out)
    print(f"{number}:{mode} -> {out} ({pix.width}x{pix.height})")


def main() -> None:
    if len(sys.argv) < 4:
        raise SystemExit("usage: real-gallery.py <kit.pdf> <out-dir> <page>:<mode>:<name> ...")
    pdf, out_dir, specs = sys.argv[1], sys.argv[2], sys.argv[3:]
    doc = pymupdf.open(pdf)
    for spec in specs:
        number, mode, name = spec.split(":", 2)
        render(doc, int(number), mode, f"{out_dir}/{name}.png")


if __name__ == "__main__":
    main()
