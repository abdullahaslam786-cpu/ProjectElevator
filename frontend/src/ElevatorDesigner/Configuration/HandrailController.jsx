import React, { useEffect, useState, useRef } from "react";
import { IoClose, IoCheckmark } from "react-icons/io5";
import { RingLoader } from "react-spinners";
import gsap from "gsap";

// ═══════════════════════════════════════════════════════════════════════════
// Handrail data & AWS layout — everything handrail-specific lives in this file.
//
// FOUR INDEPENDENT PARTS (none is connected to another):
//   1. Front Handrail  – its own style + finish
//   2. Side Handrail   – its own style + finish
//   3. Front Bumper    – ON / OFF
//   4. Side Bumper     – ON / OFF
// ═══════════════════════════════════════════════════════════════════════════

const getLocalHandrailImage = (num) => `/previewHandrails/${num}.png`;

const HANDRAIL_CATEGORIES = [
  { label: "Round", nums: [1, 2, 3] },
  { label: "Flat", nums: [13, 14, 15] },
  { label: "Oval", nums: [7, 8, 9] },
];

// `detail` is the small description line shown on each finish card.
// Edit the wording to match your real materials.
const FINISHES = [
  {
    name: "Silver",
    finish: "silver",
    image: "/buttons/silver.jpg",
    detail: "Brushed stainless steel",
    tag: "Default",
  },
  {
    name: "Gold",
    finish: "golden",
    image: "/buttons/golden.jpg",
    detail: "Brushed brass gold",
    tag: "Premium",
  },
  {
    name: "Black",
    finish: "black",
    image: "/buttons/black.jpg",
    detail: "Matte black steel",
    tag: "Modern",
  },
];

// Applied when a layer is switched ON for the first time / a style is clicked
const DEFAULT_FINISH = FINISHES[0];
const DEFAULT_STYLE = HANDRAIL_CATEGORIES[0].label.toLowerCase();

const FRONT_SPLIT_FOLDER = "FrontHandrails";
const SIDE_SPLIT_FOLDER = "SideHandrials";

const ALL_VIEWS = [1, 2, 3];
const FRONT_VIEWS = [1, 2];

const SIDE_HANDRAIL_FILES_BY_VIEW = {
  1: ["1.png"],
  2: ["1.png", "2.png"],
  3: ["1.png"],
};

// ── Bumper folders on AWS (bucket: project-elevator-2026) ──
//   SubMaterial/bumper/frontbumper/1.png, 2.png
//   SubMaterial/bumper/sidebumper/1.png, 2.png, 3.png
// The component first LOOKS UP the real keys with /api/images-by-prefix,
// and falls back to exactly the path above if the lookup finds nothing.
const BUMPER_PREFIX_CANDIDATES = [
  "SubMaterial/bumper",
  "SubMaterial/Bumper",
  "SubMaterial/bumpers",
  "bumper",
  "Bumper",
];
const BUMPER_ROOT = "SubMaterial/bumper";
const FRONT_BUMPER_FOLDER = "frontbumper";
const SIDE_BUMPER_FOLDER = "sidebumper";
const FRONT_BUMPER_IMAGES = [1, 2];
const SIDE_BUMPER_IMAGES = [1, 2, 3];
const FRONT_BUMPER_RE = /front[\s_-]?bumper/i;
const SIDE_BUMPER_RE = /side[\s_-]?bumper/i;

const makeFrontSelection = (style, finish) => ({
  style,
  finish,
  keys: Object.fromEntries(
    FRONT_VIEWS.map((v) => [
      v,
      [`SubMaterial/splithandrails/${FRONT_SPLIT_FOLDER}/${style}/${finish}/v${v}/${v}.png`],
    ])
  ),
});

const makeSideSelection = (style, finish) => ({
  style,
  finish,
  keys: Object.fromEntries(
    ALL_VIEWS.map((v) => [
      v,
      (SIDE_HANDRAIL_FILES_BY_VIEW[v] || ["1.png"]).map(
        (file) =>
          `SubMaterial/splithandrails/${SIDE_SPLIT_FOLDER}/${style}/${finish}/v${v}/${file}`
      ),
    ])
  ),
});

const LAYERS = {
  front: { label: "Front Handrail", make: makeFrontSelection },
  side: { label: "Side Handrail", make: makeSideSelection },
};

const categoryByStyle = (style) =>
  HANDRAIL_CATEGORIES.find((c) => c.label.toLowerCase() === style) || null;

// The preview image number for a given style + finish
const previewNumFor = (style, finish) => {
  const cat = categoryByStyle(style);
  if (!cat) return null;
  const fi = FINISHES.findIndex((f) => f.finish === finish);
  return cat.nums[fi >= 0 ? fi : 0];
};

const HandrailController = ({
  applyFrontHandrail,
  applySideHandrail,
  appliedFrontHandrail,
  appliedSideHandrail,
  // Bumpers – preferred: one pair of props per bumper
  applyFrontBumper,
  applySideBumper,
  appliedFrontBumper,
  appliedSideBumper,
  // Bumpers – fallback: the sub-handrail prop pair that is already wired to
  // your model. Used automatically when the four props above are missing.
  applySubHandrail,
  appliedSubHandrail,
  presignedCache = {},
  setPresignedCache,
}) => {
  const [selectedHandrail, setSelectedHandrail] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [loading, setLoading] = useState(true);
  // Which layer's style + finish options are open (null = none open).
  // Starts on whichever layer is already ON.
  const [activeLayer, setActiveLayer] = useState(() =>
    appliedFrontHandrail ? "front" : appliedSideHandrail ? "side" : null
  );
  // Problems found while loading a bumper (shown under the buttons)
  const [bumperIssues, setBumperIssues] = useState({ front: null, side: null });

  const previewContainerRef = useRef(null);

  // Remembers each layer's own last style + finish, so switching a layer
  // OFF and ON again brings back ITS choice (never the other layer's).
  const prefsRef = useRef({
    front: {
      style: appliedFrontHandrail?.style || DEFAULT_STYLE,
      finish: appliedFrontHandrail?.finish || DEFAULT_FINISH.finish,
    },
    side: {
      style: appliedSideHandrail?.style || DEFAULT_STYLE,
      finish: appliedSideHandrail?.finish || DEFAULT_FINISH.finish,
    },
  });

  // Real bumper keys found on AWS: { front: {1:key,2:key}, side: {1:key,...} }
  const bumperMapRef = useRef({ front: {}, side: {} });

  const applied = { front: appliedFrontHandrail, side: appliedSideHandrail };
  const applyFns = { front: applyFrontHandrail, side: applySideHandrail };

  const frontEnabled = !!appliedFrontHandrail;
  const sideEnabled = !!appliedSideHandrail;

  // ── Bumper mode ──
  // direct   : parent passes applyFrontBumper + applySideBumper (best)
  // fallback : parent only passes applySubHandrail -> both bumpers are
  //            merged into that one selection, still toggled independently
  const hasDirectBumpers =
    typeof applyFrontBumper === "function" && typeof applySideBumper === "function";
  const hasSubFallback = typeof applySubHandrail === "function";

  const subKeys = appliedSubHandrail?.keys
    ? Object.values(appliedSubHandrail.keys).flat()
    : [];

  const frontBumperEnabled = hasDirectBumpers
    ? !!appliedFrontBumper
    : subKeys.some((k) => FRONT_BUMPER_RE.test(k));
  const sideBumperEnabled = hasDirectBumpers
    ? !!appliedSideBumper
    : subKeys.some((k) => SIDE_BUMPER_RE.test(k));

  // Dev help: tell the developer if the parent forgot to pass something
  useEffect(() => {
    const missing = [
      ["applyFrontHandrail", applyFrontHandrail],
      ["applySideHandrail", applySideHandrail],
    ]
      .filter(([, fn]) => typeof fn !== "function")
      .map(([name]) => name);
    if (missing.length) {
      console.warn(
        `[HandrailController] Props not passed by the parent: ${missing.join(", ")}`
      );
    }
    if (!hasDirectBumpers && !hasSubFallback) {
      console.warn(
        "[HandrailController] Bumpers are NOT connected to the model. Pass applyFrontBumper + applySideBumper (+ appliedFrontBumper / appliedSideBumper), or applySubHandrail (+ appliedSubHandrail)."
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const warm = async () => {
      try {
        setLoading(true);
        await fetch("/api/images-by-prefix?prefix=previewHandrails").catch(
          () => null
        );
      } finally {
        setLoading(false);
      }
    };
    warm();
  }, []);

  // Look up the real bumper image keys on AWS
  useEffect(() => {
    let cancelled = false;

    const discover = async () => {
      for (const prefix of BUMPER_PREFIX_CANDIDATES) {
        try {
          const res = await fetch(`/api/images-by-prefix?prefix=${prefix}`);
          if (!res.ok) continue;
          const list = await res.json();
          if (!Array.isArray(list) || list.length === 0) continue;

          const front = {};
          const side = {};
          list.forEach((item) => {
            const key = item?.key || "";
            if (!/\.png$/i.test(key)) return;
            const m = key.match(/(\d+)\.png$/i);
            if (!m) return;
            const n = parseInt(m[1], 10);
            if (FRONT_BUMPER_RE.test(key)) front[n] = key;
            else if (SIDE_BUMPER_RE.test(key)) side[n] = key;
          });

          if (Object.keys(front).length || Object.keys(side).length) {
            if (!cancelled) bumperMapRef.current = { front, side };
            console.info("[HandrailController] Bumper images found on AWS:", {
              front,
              side,
            });
            return;
          }
        } catch {
          /* try next prefix */
        }
      }
      console.warn(
        "[HandrailController] The bumper lookup found nothing, using the fixed path",
        `${BUMPER_ROOT}/${FRONT_BUMPER_FOLDER} and ${BUMPER_ROOT}/${SIDE_BUMPER_FOLDER}`
      );
    };

    discover();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!previewContainerRef.current) return;
    if (previewUrl) {
      gsap.to(previewContainerRef.current, {
        height: 250,
        duration: 0.5,
        ease: "power3.out",
      });
    } else {
      gsap.to(previewContainerRef.current, {
        height: 0,
        duration: 0.4,
        ease: "power3.inOut",
      });
    }
  }, [previewUrl]);

  // Builds a bumper selection from the real AWS keys (or the fixed path)
  const buildBumperSelection = (which) => {
    const found = bumperMapRef.current[which] || {};
    const nums = Object.keys(found)
      .map(Number)
      .sort((a, b) => a - b);

    if (nums.length) {
      return {
        keys: Object.fromEntries(nums.map((n) => [n, [found[n]]])),
      };
    }

    const folder = which === "front" ? FRONT_BUMPER_FOLDER : SIDE_BUMPER_FOLDER;
    const images = which === "front" ? FRONT_BUMPER_IMAGES : SIDE_BUMPER_IMAGES;
    return {
      keys: Object.fromEntries(
        images.map((n) => [n, [`${BUMPER_ROOT}/${folder}/${n}.png`]])
      ),
    };
  };

  // Fallback mode: merge the bumpers that should be ON into ONE selection
  // (front bumper images first, then side bumper images, per view)
  const mergeBumpers = (frontOn, sideOn) => {
    const f = frontOn ? buildBumperSelection("front").keys : {};
    const s = sideOn ? buildBumperSelection("side").keys : {};
    const views = [...new Set([...Object.keys(f), ...Object.keys(s)])].sort();
    if (!views.length) return null;
    return {
      keys: Object.fromEntries(
        views.map((v) => [v, [...(f[v] || []), ...(s[v] || [])]])
      ),
    };
  };

  const setIssue = (which, message) =>
    setBumperIssues((prev) => ({ ...prev, [which]: message }));

  // Checks that every image of a bumper really loads from AWS
  const verifyBumper = async (which) => {
    const label = which === "front" ? "Front bumper" : "Side bumper";
    const folder = which === "front" ? FRONT_BUMPER_FOLDER : SIDE_BUMPER_FOLDER;
    const keys = Object.values(buildBumperSelection(which).keys).flat();

    const results = await Promise.all(
      keys.map(async (key) => {
        try {
          const r = await fetch(`/api/presign-single?key=${encodeURIComponent(key)}`);
          if (!r.ok) return { key, ok: false };
          const data = await r.json();
          if (!data?.url) return { key, ok: false };
          await new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = resolve;
            img.onerror = reject;
            img.src = data.url;
          });
          return { key, ok: true };
        } catch {
          return { key, ok: false };
        }
      })
    );

    const bad = results.filter((r) => !r.ok);
    if (bad.length) {
      console.warn(`[HandrailController] ${label}: could not load from AWS:`, bad.map((b) => b.key));
      setIssue(
        which,
        `${label}: ${bad.length} of ${results.length} image(s) could not be loaded from AWS (${bad
          .map((b) => b.key.split("/").pop())
          .join(", ")}). Check the file names inside "${folder}".`
      );
    } else {
      console.info(`[HandrailController] ${label}: all ${results.length} images loaded from AWS.`);
      setIssue(which, null);
    }
  };

  const cacheRef = useRef(presignedCache);
  cacheRef.current = presignedCache;
  const inFlightRef = useRef(new Set());

  // Pre-sign every AWS image key that is currently applied
  // (both handrails + both bumpers) so the model can load them.
  useEffect(() => {
    if (!setPresignedCache) return;

    const keys = [
      appliedFrontHandrail,
      appliedSideHandrail,
      appliedFrontBumper,
      appliedSideBumper,
      appliedSubHandrail,
    ].flatMap((a) => (a?.keys ? Object.values(a.keys).flat() : []));

    keys.forEach((key) => {
      if (cacheRef.current[key] || inFlightRef.current.has(key)) return;
      inFlightRef.current.add(key);

      fetch(`/api/presign-single?key=${encodeURIComponent(key)}`)
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((data) => {
          if (data.url) setPresignedCache((prev) => ({ ...prev, [key]: data.url }));
        })
        .catch(() => {})
        .finally(() => inFlightRef.current.delete(key));
    });
  }, [
    appliedFrontHandrail,
    appliedSideHandrail,
    appliedFrontBumper,
    appliedSideBumper,
    appliedSubHandrail,
    setPresignedCache,
  ]);

  useEffect(() => {
    if (appliedFrontHandrail && !appliedFrontHandrail.keys && appliedFrontHandrail.style) {
      applyFrontHandrail?.(
        makeFrontSelection(appliedFrontHandrail.style, appliedFrontHandrail.finish)
      );
    }
  }, [appliedFrontHandrail, applyFrontHandrail]);

  useEffect(() => {
    if (appliedSideHandrail && !appliedSideHandrail.keys && appliedSideHandrail.style) {
      applySideHandrail?.(
        makeSideSelection(appliedSideHandrail.style, appliedSideHandrail.finish)
      );
    }
  }, [appliedSideHandrail, applySideHandrail]);

  useEffect(() => {
    if (appliedFrontBumper && !appliedFrontBumper.keys) {
      applyFrontBumper?.(buildBumperSelection("front"));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appliedFrontBumper, applyFrontBumper]);

  useEffect(() => {
    if (appliedSideBumper && !appliedSideBumper.keys) {
      applySideBumper?.(buildBumperSelection("side"));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appliedSideBumper, applySideBumper]);

  const showPreview = (num) => {
    if (!num) return;
    setSelectedHandrail(num);
    setPreviewUrl(getLocalHandrailImage(num));
  };

  // Applies a style + finish to ONE layer only (never touches the other)
  const applyToLayer = (layer, style, finish) => {
    prefsRef.current[layer] = { style, finish };
    applyFns[layer]?.(LAYERS[layer].make(style, finish));
    showPreview(previewNumFor(style, finish));
  };

  // The open layer (the one whose options are shown) and its OWN state
  const layerApplied = activeLayer ? applied[activeLayer] : null;
  const layerEnabled = !!layerApplied;
  const layerStyle = layerApplied?.style || null;
  const layerCategory = categoryByStyle(layerStyle);
  const layerLabel = activeLayer ? LAYERS[activeLayer].label : "";
  const currentFinishInfo = FINISHES.find((f) => f.finish === layerApplied?.finish);

  // Clicking a style image changes the style of the OPEN layer only,
  // in the default finish (Silver). If no layer is open, it switches the
  // Front handrail ON with that style. The other layer is never touched.
  const handleCategoryClick = (idx) => {
    const style = HANDRAIL_CATEGORIES[idx].label.toLowerCase();
    const layer = activeLayer && applied[activeLayer] ? activeLayer : "front";

    applyToLayer(layer, style, DEFAULT_FINISH.finish);
    setActiveLayer(layer);
  };

  // Clicking a finish card changes the finish of the OPEN layer only
  const handleFinishSelect = (finish) => {
    if (!activeLayer || !layerStyle) return;
    applyToLayer(activeLayer, layerStyle, finish);
  };

  // ── Front / Side handrail ON-OFF ──
  const turnOffLayer = (layer) => {
    applyFns[layer]?.(null);

    if (activeLayer === layer) {
      const other = layer === "front" ? "side" : "front";
      setActiveLayer(applied[other] ? other : null);
    }
  };

  // Click behaviour (each layer only affects itself):
  //  • layer OFF                      -> turn it ON with ITS last style/finish and open its options
  //  • layer ON but options not open  -> just open its options
  //  • layer ON and options open      -> turn it OFF and close the options
  const handleLayerToggle = (layer) => {
    if (applied[layer]) {
      if (activeLayer === layer) turnOffLayer(layer);
      else setActiveLayer(layer);
      return;
    }

    const { style, finish } = prefsRef.current[layer];
    applyToLayer(layer, style, finish);
    setActiveLayer(layer);
  };

  // ── Bumper ON/OFF (independent from handrails and from each other) ──
  const toggleBumper = (which) => {
    const turningOn = which === "front" ? !frontBumperEnabled : !sideBumperEnabled;

    if (hasDirectBumpers) {
      const fn = which === "front" ? applyFrontBumper : applySideBumper;
      fn(turningOn ? buildBumperSelection(which) : null);
    } else if (hasSubFallback) {
      const nextFront = which === "front" ? turningOn : frontBumperEnabled;
      const nextSide = which === "side" ? turningOn : sideBumperEnabled;
      applySubHandrail(mergeBumpers(nextFront, nextSide));
    } else {
      setIssue(
        which,
        `${which === "front" ? "Front" : "Side"} bumper is not connected to the model: the parent component must pass applyFrontBumper / applySideBumper (or applySubHandrail).`
      );
      return;
    }

    if (turningOn) verifyBumper(which);
    else setIssue(which, null);
  };

  const toggleFrontBumper = () => toggleBumper("front");
  const toggleSideBumper = () => toggleBumper("side");

  const renderStatus = (on) => (
    <div className={`hrc-tab-status ${on ? "on" : ""}`}>
      <span className="hrc-tab-dot" />
      {on ? "ON" : "OFF"}
    </div>
  );

  // Silver / Gold / Black cards of the OPEN layer, using ITS OWN style
  const renderFinishCards = () => {
    if (!layerCategory) return null;

    return (
      <div className="hrc-finish-cards">
        {FINISHES.map((item) => {
          const isSelected = layerApplied?.finish === item.finish;

          return (
            <div
              key={item.name}
              role="button"
              tabIndex={0}
              className={`hrc-finish-card ${isSelected ? "selected" : ""}`}
              onClick={() => handleFinishSelect(item.finish)}
              onKeyDown={(e) =>
                (e.key === "Enter" || e.key === " ") && handleFinishSelect(item.finish)
              }
            >
              <span className="hrc-finish-tag">{item.tag}</span>
              <div className="swatch-button">
                <div
                  className="hrc-finish-circle"
                  style={{ backgroundImage: `url(${item.image})` }}
                >
                  {isSelected && (
                    <div className="hrc-finish-check">
                      <IoCheckmark size={12} />
                    </div>
                  )}
                </div>
              </div>
              <div className="hrc-finish-name">{item.name}</div>
              <div className="hrc-finish-detail">{item.detail}</div>
              <div className="hrc-finish-style">{layerStyle} profile</div>
            </div>
          );
        })}

        <div
          role="button"
          tabIndex={0}
          className="hrc-finish-card off-card"
          onClick={() => turnOffLayer(activeLayer)}
          onKeyDown={(e) =>
            (e.key === "Enter" || e.key === " ") && turnOffLayer(activeLayer)
          }
        >
          <span className="hrc-finish-tag">None</span>
          <div className="swatch-button">
            <div className="hrc-finish-circle off">
              <IoClose size={22} />
            </div>
          </div>
          <div className="hrc-finish-name">Off</div>
          <div className="hrc-finish-detail">Remove this handrail</div>
          <div className="hrc-finish-style">no material</div>
        </div>
      </div>
    );
  };

  const renderFinishSectionBody = () => {
    if (!activeLayer || !layerEnabled) {
      return (
        <div className="hrc-panel-empty">
          Turn on Front or Side Handrail above to pick a style and finish.
        </div>
      );
    }
    return renderFinishCards();
  };

  const renderLayerButton = (layer, enabled) => (
    <div
      role="switch"
      tabIndex={0}
      aria-checked={enabled}
      className={`hrc-luxury-btn hrc-tab ${activeLayer === layer ? "active" : ""}`}
      onClick={() => handleLayerToggle(layer)}
      onKeyDown={(e) =>
        (e.key === "Enter" || e.key === " ") && handleLayerToggle(layer)
      }
    >
      <div className="hrc-btn-glaze" />
      <div className="hrc-tab-content">
        <div className="hrc-btn-text">{LAYERS[layer].label}</div>
        {renderStatus(enabled)}
      </div>
    </div>
  );

  // Simple ON/OFF button used for the two bumpers
  const renderBumperButton = (label, enabled, onToggle) => (
    <div
      role="switch"
      tabIndex={0}
      aria-checked={enabled}
      className={`hrc-luxury-btn hrc-tab ${enabled ? "active" : ""}`}
      onClick={onToggle}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onToggle()}
    >
      <div className="hrc-btn-glaze" />
      <div className="hrc-tab-content">
        <div className="hrc-btn-text">{label}</div>
        {renderStatus(enabled)}
      </div>
    </div>
  );

  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@300;400;500&family=Jost:wght@200;300;400;500;600;700&display=swap');

        .hrc-root {
          font-family: 'Jost', sans-serif;
          color: #5C4A26;
          background: linear-gradient(180deg, #FFFDF8, #F7F1E4);
          height: 100%;
          display: flex;
          flex-direction: column;
        }

        .hrc-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 7px 24px;
          background: #FFFFFF;
          border-bottom: 1px solid #EADFC8;
          flex-shrink: 0;
        }

        .hrc-header-title {
          font-family: 'Cormorant Garamond', serif;
          font-size: 13px;
          font-weight: 900;
          letter-spacing: 0.15em;
          color: #4A3826;
        }

        .hrc-preview {
          position: relative;
          overflow: hidden;
          background: #F7F1E4;
          height: 0px;
          flex-shrink: 0;
        }

        .hrc-preview-img {
          width: 100%;
          height: 100%;
          object-fit: cover;
        }

        .hrc-preview-overlay {
          position: absolute;
          inset: 0;
          background: linear-gradient(to top, rgba(74,56,38,0.85) 0%, transparent 55%);
          display: flex;
          flex-direction: column;
          justify-content: flex-end;
          padding: 20px;
        }

        .hrc-preview-name {
          font-family: 'Cormorant Garamond', serif;
          font-size: 16px;
          font-weight: 400;
          color: #FFFDF6;
          letter-spacing: 0.1em;
        }

        .hrc-content {
          flex: 1 1 auto;
          min-height: 0;
          overflow-y: auto;
          overflow-x: hidden;
          background: linear-gradient(180deg, #FFFDF8, #F7F1E4);
          scrollbar-width: thin;
          scrollbar-color: #C9974E #F7F1E4;
        }

        .hrc-section-label {
          display: flex;
          align-items: center;
          gap: 12px;
          padding: 6px 14px;
        }

        .hrc-section-label span {
          font-size: 9px;
          font-weight: 500;
          letter-spacing: 0.35em;
          text-transform: uppercase;
          color: #AA9154;
        }

        .hrc-section-label::after {
          content: '';
          flex: 1;
          height: 1px;
          background: #EADFC8;
        }

        .hrc-category-grid {
          display: grid;
          grid-template-columns: repeat(4, 1fr);
          gap: 12px;
          padding: 0 14px;
        }

        .hrc-category-card {
          position: relative;
          display: flex;
          flex-direction: column;
          cursor: pointer;
          background: #FFFFFF;
          border: 1px solid #E7DFCB;
          border-radius: 10px;
          overflow: hidden;
          width: 86%;
          margin: 0 auto;
          transition: border-color 0.3s ease, transform 0.3s cubic-bezier(0.25, 1, 0.33, 1), box-shadow 0.3s ease;
        }

        .hrc-category-image-wrap {
          position: relative;
          aspect-ratio: 1;
          background: #FBF7EC;
        }

        .hrc-category-image-wrap img {
          width: 100%;
          height: 100%;
          object-fit: cover;
          opacity: 0.92;
          transition: opacity 0.3s ease, transform 0.3s ease;
        }

        .hrc-category-check {
          position: absolute;
          top: 6px;
          right: 6px;
          width: 18px;
          height: 18px;
          border-radius: 50%;
          background: linear-gradient(135deg, #E7A94C 0%, #C9974E 100%);
          color: #FFFFFF;
          display: flex;
          align-items: center;
          justify-content: center;
          box-shadow: 0 2px 6px rgba(74, 56, 38, 0.35);
        }

        .hrc-category-label {
          padding: 5px 4px;
          text-align: center;
          font-size: 9px;
          font-weight: 600;
          letter-spacing: 0.12em;
          text-transform: uppercase;
          color: #8F7A4F;
          background: #FFFDF6;
          border-top: 1px solid #F0E8D2;
          transition: background 0.3s ease, color 0.3s ease;
        }

        .hrc-category-card:hover {
          border-color: #C9974E;
          transform: translateY(-2px);
          box-shadow: 0 8px 18px rgba(180, 140, 70, 0.18);
        }

        .hrc-category-card:hover img {
          opacity: 1;
          transform: scale(1.03);
        }

        .hrc-category-card.expanded {
          border-color: #C9974E;
          box-shadow: 0 8px 20px rgba(201, 151, 78, 0.3);
        }

        .hrc-category-card.expanded .hrc-category-label {
          background: linear-gradient(135deg, #F7ECD8 0%, #F0DEB8 100%);
          color: #5C4A26;
        }

        .hrc-luxury-btn {
          position: relative;
          height: 35px;
          background: #FFFFFF;
          border: 1px solid #E7DFCB;
          border-radius: 6px;
          overflow: hidden;
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
          transition: border-color 0.3s ease, box-shadow 0.3s ease, transform 0.2s ease;
        }

        .hrc-btn-glaze {
          position: absolute;
          inset: 0;
          background: linear-gradient(90deg, #F7ECD8 0%, #F0DEB8 100%);
          transform: translateX(-100%);
          transition: transform 0.35s cubic-bezier(0.25, 1, 0.33, 1), background 0.3s ease;
          z-index: 1;
        }

        .hrc-btn-text {
          position: relative;
          font-size: 11px;
          font-weight: 500;
          letter-spacing: 0.2em;
          text-transform: uppercase;
          color: #8F7A4F;
          z-index: 2;
          transition: color 0.3s ease;
        }

        .hrc-luxury-btn:not(.active):hover {
          border-color: #D6C394;
          transform: translateY(-1px);
        }

        .hrc-luxury-btn:not(.active):hover .hrc-btn-glaze {
          transform: translateX(0);
        }

        .hrc-luxury-btn:not(.active):hover .hrc-btn-text {
          color: #5C4A26;
        }

        .hrc-luxury-btn:active {
          transform: translateY(0) scale(0.98);
        }

        .hrc-luxury-btn.active {
          border-color: #C9974E;
          background: #FFFCF3;
          box-shadow: 0 4px 14px rgba(201, 151, 78, 0.2);
        }

        .hrc-luxury-btn.active .hrc-btn-glaze {
          transform: translateX(0);
          background: linear-gradient(135deg, #F7ECD8 0%, #EFDBAF 100%);
        }

        .hrc-luxury-btn.active .hrc-btn-text {
          color: #5C4A26;
          font-weight: 700;
        }

        .hrc-tab-row {
          display: flex;
          align-items: stretch;
          justify-content: center;
          flex-wrap: nowrap;
          gap: 8px;
          padding: 4px 14px 0;
        }

        .hrc-luxury-btn.hrc-tab {
          flex: 1 1 0;
          min-width: 0;
          height: auto;
          min-height: 46px;
          padding: 5px 6px;
        }

        .hrc-tab-content {
          position: relative;
          z-index: 2;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 3px;
          text-align: center;
        }

        .hrc-tab .hrc-btn-text {
          font-size: 9px;
          letter-spacing: 0.1em;
          line-height: 1.25;
        }

        .hrc-tab-status {
          display: flex;
          align-items: center;
          gap: 4px;
          font-size: 8px;
          font-weight: 600;
          letter-spacing: 0.2em;
          color: #B9AD8C;
          transition: color 0.3s ease;
        }

        .hrc-tab-status.on {
          color: #B27B1F;
        }

        .hrc-tab-dot {
          width: 6px;
          height: 6px;
          border-radius: 50%;
          background: #DDD3B8;
          transition: background 0.3s ease, box-shadow 0.3s ease;
        }

        .hrc-tab-status.on .hrc-tab-dot {
          background: #C9974E;
          box-shadow: 0 0 0 3px rgba(201, 151, 78, 0.22);
        }

        @media (max-width: 420px) {
          .hrc-tab-row { gap: 6px; padding: 4px 10px 0; }
          .hrc-tab .hrc-btn-text { font-size: 8px; letter-spacing: 0.05em; }
        }

        /* Shown only when a bumper has a problem */
        .hrc-bumper-issue {
          margin: 8px 14px 0;
          padding: 8px 12px;
          font-size: 10px;
          line-height: 1.5;
          letter-spacing: 0.04em;
          color: #8A3B22;
          background: #FFF4EE;
          border: 1px solid #F0CDBB;
          border-radius: 8px;
        }

        .hrc-apply-btn {
          padding: 8px 20px;
          background: transparent;
          border: 1px solid #FFF3D6;
          font-family: 'Jost', sans-serif;
          font-size: 9px;
          font-weight: 500;
          letter-spacing: 0.2em;
          text-transform: uppercase;
          color: #FFF3D6;
          cursor: pointer;
          border-radius: 3px;
          transition: all 0.3s;
        }

        .hrc-apply-btn:hover {
          background: linear-gradient(135deg, #E7A94C 0%, #C9974E 100%);
          border-color: #C9974E;
          color: #FFFFFF;
          box-shadow: 0 4px 12px rgba(184, 142, 47, 0.25);
        }

        .hrc-preview-close {
          position: absolute;
          top: 16px;
          right: 16px;
          width: 32px;
          height: 32px;
          border-radius: 50%;
          background: rgba(255, 253, 246, 0.9);
          border: 1px solid #E7DFCB;
          color: #5C4A26;
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          transition: all 0.3s;
        }

        .hrc-preview-close:hover {
          background: #FFFFFF;
          border-color: #C9974E;
        }

        /* ── Full-width finish section ── */
        .hrc-finish-section {
          padding: 12px 14px 0;
        }

        .hrc-panel {
          padding: 14px 16px 16px;
        
        }

        .hrc-panel-head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          flex-wrap: wrap;
          margin-bottom: 14px;
        }

        .hrc-panel-title {
          font-size: 9px;
          font-weight: 600;
          letter-spacing: 0.3em;
          text-transform: uppercase;
          color: #8F7A4F;
        }

        .hrc-panel-badge {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 4px 10px;
          font-size: 9px;
          font-weight: 600;
          letter-spacing: 0.14em;
          text-transform: uppercase;
          color: #5C4A26;
          background: linear-gradient(135deg, #F7ECD8 0%, #F0DEB8 100%);
          border: 1px solid #E7D3A8;
          border-radius: 999px;
        }

        .hrc-panel-empty {
          text-align: center;
          font-size: 10px;
          font-weight: 400;
          line-height: 1.6;
          letter-spacing: 0.08em;
          color: #AA9154;
          padding: 22px 12px;
        }

        .hrc-finish-cards {
          display: grid;
          grid-template-columns: repeat(4, 1fr);
          gap: 10px;
          animation: hrc-finish-in 0.3s ease;
        }

        @keyframes hrc-finish-in {
          from { opacity: 0; transform: translateY(-6px); }
          to { opacity: 1; transform: translateY(0); }
        }

        @media (max-width: 520px) {
          .hrc-finish-cards { grid-template-columns: repeat(2, 1fr); }
        }

        .hrc-finish-card {
          position: relative;
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 4px;
          padding: 26px 8px 12px;
          cursor: pointer;
          background: #FFFDF6;
          border: 1px solid #E7DFCB;
          border-radius: 12px;
          text-align: center;
          outline: none;
          transition: border-color 0.3s ease, transform 0.3s cubic-bezier(0.25, 1, 0.33, 1), box-shadow 0.3s ease, background 0.3s ease;
        }

        .hrc-finish-card:hover {
          border-color: #C9974E;
          transform: translateY(-2px);
          box-shadow: 0 8px 18px rgba(180, 140, 70, 0.18);
        }

        .hrc-finish-card:focus-visible {
          box-shadow: 0 0 0 3px rgba(201, 151, 78, 0.3);
        }

        .hrc-finish-card.selected {
          border-color: #C9974E;
          background: linear-gradient(180deg, #FFFCF3 0%, #F7ECD8 100%);
          box-shadow: 0 8px 20px rgba(201, 151, 78, 0.28);
        }

        .hrc-finish-tag {
          position: absolute;
          top: 8px;
          left: 8px;
          padding: 2px 7px;
          font-size: 7px;
          font-weight: 600;
          letter-spacing: 0.2em;
          text-transform: uppercase;
          color: #AA9154;
          background: #FFFFFF;
          border: 1px solid #EADFC8;
          border-radius: 999px;
        }

        .hrc-finish-card.selected .hrc-finish-tag {
          color: #5C4A26;
          border-color: #E0C98E;
        }

        .swatch-button {
          position: relative;
          display: flex;
          align-items: center;
          justify-content: center;
          margin-bottom: 4px;
        }

        .hrc-finish-circle {
          position: relative;
          width: 64px;
          height: 64px;
          border-radius: 50%;
          border: 2px solid #E7DFCB;
          background-color: #FBF7EC;
          background-position: center;
          background-repeat: no-repeat;
          background-size: 180% 125%;
          overflow: visible;
          box-shadow: 0 3px 8px rgba(92, 74, 38, 0.12);
          transition: border-color 0.3s ease, box-shadow 0.3s ease;
        }

        .hrc-finish-circle.off {
          display: flex;
          align-items: center;
          justify-content: center;
          background: #FFFDF6;
          color: #AA9154;
          background-size: cover;
        }

        .hrc-finish-card.selected .hrc-finish-circle {
          border-color: #C9974E;
          box-shadow: 0 0 0 3px rgba(201, 151, 78, 0.25);
        }

        .hrc-finish-check {
          position: absolute;
          bottom: -4px;
          right: -4px;
          width: 20px;
          height: 20px;
          border-radius: 50%;
          background: linear-gradient(135deg, #E7A94C 0%, #C9974E 100%);
          color: #FFFFFF;
          display: flex;
          align-items: center;
          justify-content: center;
          box-shadow: 0 2px 6px rgba(74, 56, 38, 0.35);
          border: 2px solid #FFFDF8;
          z-index: 5;
        }

        .hrc-finish-name {
          font-size: 11px;
          font-weight: 700;
          letter-spacing: 0.18em;
          text-transform: uppercase;
          color: #8F7A4F;
          transition: color 0.3s ease;
        }

        .hrc-finish-card.selected .hrc-finish-name {
          color: #4A3826;
        }

        .hrc-finish-detail {
          font-size: 10px;
          font-weight: 400;
          line-height: 1.35;
          letter-spacing: 0.03em;
          color: #8F7A4F;
        }

        .hrc-finish-style {
          margin-top: 2px;
          font-size: 8px;
          font-weight: 500;
          letter-spacing: 0.2em;
          text-transform: uppercase;
          color: #B9AD8C;
        }
      `}</style>

      <div className="hrc-root">
        <div className="hrc-header">
          <div style={{ display: "flex", flexDirection: "column", gap: 0 }}>
            <div className="hrc-header-title">HANDRAIL CONFIGURATOR</div>
            <div className="text-[11px] text-[#AA9154] tracking-[0.15em] font-light">
              Select a handrail style and finish to complete your design.
            </div>
          </div>
          <div
            style={{
              fontSize: 9,
              letterSpacing: "0.25em",
              color: "#C9974E",
              textTransform: "uppercase",
              fontWeight: 700,
            }}
          >
            Premium Finishes
          </div>
        </div>

        <div ref={previewContainerRef} className="hrc-preview">
          {previewUrl && (
            <>
              <img
                src={previewUrl}
                alt={`Handrail ${selectedHandrail}`}
                className="hrc-preview-img"
              />
              <div className="hrc-preview-overlay">
                <div className="hrc-preview-name">
                  EXTERIOR PROFILE OPTION 0{selectedHandrail}
                </div>
                <div style={{ marginTop: "12px" }}>
                  <button className="hrc-apply-btn" onClick={() => {}}>
                    CONFIRM LAYER
                  </button>
                </div>
              </div>
              <button
                className="hrc-preview-close"
                onClick={() => {
                  setPreviewUrl(null);
                  setSelectedHandrail(null);
                }}
              >
                <IoClose size={16} />
              </button>
            </>
          )}
        </div>

        <div className="hrc-content">
          <div className="hrc-section-label">
            <span>
              SELECT HANDRAIL STYLE{activeLayer && layerEnabled ? ` · ${layerLabel}` : ""}
            </span>
          </div>

          {loading ? (
            <div className="flex flex-col items-center justify-center py-24">
              <RingLoader color="#C9974E" size={45} />
              <p className="mt-5 text-[10px] tracking-[0.3em] text-[#AA9154] font-light">
                COMPILING TEXTURE SWATCHES
              </p>
            </div>
          ) : (
            <div className="hrc-category-grid">
              {HANDRAIL_CATEGORIES.map((cat, idx) => {
                // A style card is highlighted only for the OPEN layer's own style
                const isActive =
                  layerEnabled && layerStyle === cat.label.toLowerCase();
                return (
                  <div
                    key={cat.label}
                    className={`hrc-category-card ${isActive ? "expanded" : ""}`}
                    onClick={() => handleCategoryClick(idx)}
                  >
                    <div className="hrc-category-image-wrap">
                      <img
                        src={getLocalHandrailImage(cat.nums[0])}
                        alt={cat.label}
                      />
                      {isActive && (
                        <div className="hrc-category-check">
                          <IoCheckmark size={12} />
                        </div>
                      )}
                    </div>
                    <div className="hrc-category-label">{cat.label}</div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="hrc-section-label" style={{ marginTop: 14 }}>
            <span>HANDRAIL OPTIONS</span>
          </div>

          {/* Four independent buttons.
              Front / Side Handrail: the highlighted one has its style + finish open below.
              Front / Side Bumper: plain ON / OFF. */}
          <div className="hrc-tab-row flex items-center justify-center">
            {renderLayerButton("front", frontEnabled)}
            {renderLayerButton("side", sideEnabled)}
            {renderBumperButton("Front Bumper", frontBumperEnabled, toggleFrontBumper)}
            {renderBumperButton("Side Bumper", sideBumperEnabled, toggleSideBumper)}
          </div>

          {bumperIssues.front && (
            <div className="hrc-bumper-issue" role="alert">
              {bumperIssues.front}
            </div>
          )}
          {bumperIssues.side && (
            <div className="hrc-bumper-issue" role="alert">
              {bumperIssues.side}
            </div>
          )}

          {/* ── Finish cards: full width (one panel, for the open layer) ── */}
          <div className="hrc-finish-section">
            <div className="hrc-panel">
              <div className="hrc-panel-head">
                <div className="hrc-panel-title">
                  Handrail Finish{activeLayer && layerEnabled ? ` · ${layerLabel}` : ""}
                </div>
                {activeLayer && layerEnabled && layerStyle && (
                  <div className="hrc-panel-badge">
                    {currentFinishInfo?.name || layerApplied.finish} · {layerStyle}
                  </div>
                )}
              </div>
              {renderFinishSectionBody()}
            </div>
          </div>

          <div className="pb-14" />
        </div>
      </div>
    </>
  );
};

export default HandrailController;