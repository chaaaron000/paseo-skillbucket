/**
 * Drag and drop with React Native's responder system, so it works wherever plugin screens run.
 * A drag starts only on a mostly horizontal move, so vertical scrolling keeps working. Every
 * draggable row also has a button doing the same thing, for touch screens and keyboards.
 */
import { Icon } from "@getpaseo/plugin/client/ui";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PanResponder, Text, View, type StyleProp, type ViewStyle } from "react-native";
import type { MaybeText } from "../shared/types.ts";
import { measure, type Rect } from "./overlay.tsx";
import type { Styles } from "./ui.tsx";

export interface DragPayload {
  kind: "skill" | "group";
  id: string;
  label: string;
}

interface Zone {
  ref: { current: View | null };
  onDrop(payload: DragPayload): void;
}

interface DragApi {
  start(payload: DragPayload, x: number, y: number): void;
  move(x: number, y: number): void;
  end(x: number, y: number): void;
  cancel(): void;
  register(id: string, zone: Zone): () => void;
}

/** Stable for the root's lifetime, so registrations do not churn during a drag. */
const DragContext = createContext<DragApi | null>(null);
const HoverContext = createContext<MaybeText>(null);

const inside = (rect: Rect | null, x: number, y: number) =>
  Boolean(rect && x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height);

export function DragRoot({ styles, children, style }: { styles: Styles; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const root = useRef<View | null>(null);
  const zones = useRef(new Map<string, Zone>());
  const rects = useRef(new Map<string, Rect | null>());
  const origin = useRef<Rect | null>(null);
  const [drag, setDrag] = useState<{ payload: DragPayload; x: number; y: number } | null>(null);
  const [hovering, setHovering] = useState<MaybeText>(null);
  const current = useRef<DragPayload | null>(null);

  const hitTest = (x: number, y: number) => [...rects.current].find(([, rect]) => inside(rect, x, y))?.[0] ?? null;

  const api = useMemo<DragApi>(
    () => ({
      start(payload, x, y) {
        current.current = payload;
        setDrag({ payload, x, y });
        // Zones do not move during a drag; measure them once.
        void Promise.all([
          measure(root.current).then((rect) => (origin.current = rect)),
          ...[...zones.current].map(([id, zone]) => measure(zone.ref.current).then((rect) => rects.current.set(id, rect))),
        ]);
      },
      move(x, y) {
        if (!current.current) return;
        setDrag((value) => (value ? { ...value, x, y } : value));
        setHovering(hitTest(x, y));
      },
      end(x, y) {
        const payload = current.current;
        const target = hitTest(x, y);
        current.current = null;
        setDrag(null);
        setHovering(null);
        if (payload && target) zones.current.get(target)?.onDrop(payload);
      },
      cancel() {
        current.current = null;
        setDrag(null);
        setHovering(null);
      },
      register(id, zone) {
        zones.current.set(id, zone);
        return () => {
          zones.current.delete(id);
          rects.current.delete(id);
        };
      },
    }),
    [],
  );

  const offset = origin.current ?? { x: 0, y: 0 };
  return (
    <DragContext.Provider value={api}>
      <HoverContext.Provider value={hovering}>
      <View ref={root} style={[{ flex: 1 }, style]}>
        {children}
        {drag ? (
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              left: drag.x - offset.x + 12,
              top: drag.y - offset.y + 8,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingHorizontal: 10,
              paddingVertical: 6,
              borderRadius: 8,
              backgroundColor: styles.colors.accent,
              opacity: 0.9,
            }}
          >
            {drag.payload.kind === "group" ? <Icon name="Layers" size={14} color={styles.colors.accentForeground} /> : null}
            <Text style={{ color: styles.colors.accentForeground, fontSize: 13 }}>{drag.payload.label}</Text>
          </View>
        ) : null}
      </View>
      </HoverContext.Provider>
    </DragContext.Provider>
  );
}

let lastDragEnd = 0;
/** On the web, releasing a drag over the row it began on also counts as a click there. */
const CLICK_AFTER_DRAG_MS = 150;

/** A press handler for inside a draggable row: the release that ends a drag is not a press. */
export function unlessDragged(press: () => void): () => void {
  return () => {
    if (Date.now() - lastDragEnd > CLICK_AFTER_DRAG_MS) press();
  };
}

/** Pan handlers for a row that can be dragged. Inert outside a DragRoot or when disabled. */
export function useDraggable(payload: DragPayload, enabled = true) {
  const api = useContext(DragContext);
  const latest = useRef(payload);
  latest.current = payload;
  return useMemo(() => {
    if (!api || !enabled) return {};
    const responder = PanResponder.create({
      // Capture, so a Pressable inside the row does not keep the gesture; horizontal only.
      onMoveShouldSetPanResponderCapture: (_event, gesture) =>
        Math.abs(gesture.dx) > 12 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.5,
      onPanResponderGrant: (_event, gesture) => api.start(latest.current, gesture.moveX, gesture.moveY),
      onPanResponderMove: (_event, gesture) => api.move(gesture.moveX, gesture.moveY),
      onPanResponderRelease: (_event, gesture) => {
        lastDragEnd = Date.now();
        api.end(gesture.moveX, gesture.moveY);
      },
      onPanResponderTerminate: () => {
        lastDragEnd = Date.now();
        api.cancel();
      },
      onPanResponderTerminationRequest: () => false,
    });
    return responder.panHandlers;
  }, [api, enabled]);
}

/** A region that accepts drops; highlighted while something is dragged over it. */
export function DropZone({
  id,
  styles,
  onDrop,
  children,
  style,
}: {
  id: string;
  styles: Styles;
  onDrop(payload: DragPayload): void;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const api = useContext(DragContext);
  const hovering = useContext(HoverContext);
  const ref = useRef<View | null>(null);
  const handler = useRef(onDrop);
  handler.current = onDrop;
  useEffect(() => api?.register(id, { ref, onDrop: (payload) => handler.current(payload) }), [api, id]);
  const active = hovering === id;
  return (
    <View
      ref={ref}
      style={[style, active ? { backgroundColor: styles.colors.surface2, borderColor: styles.colors.accent, borderWidth: 2 } : null]}
    >
      {children}
    </View>
  );
}
