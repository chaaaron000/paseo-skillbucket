/**
 * One layer above a whole screen for menus and hover hints. React Native has no portal, and every
 * view is its own stacking context, so a menu drawn inside a pane is clipped by the pane or covered
 * by its neighbours. Drawn here it is clamped to the screen and a press anywhere else closes it.
 */
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { Pressable, Text, View, type StyleProp, type ViewStyle } from "react-native";
import type { Styles } from "./ui.tsx";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A view's place in the window, or null when it is not laid out. */
export function measure(view: View | null): Promise<Rect | null> {
  return new Promise((resolve) => {
    if (!view) return resolve(null);
    view.measureInWindow((x, y, width, height) => resolve({ x, y, width, height }));
  });
}

/** Which edge of the control a hint lines up with; auto picks the one that keeps it on screen. */
export type Align = "left" | "right" | "auto";

/** Identity of the control that opened something; nothing else about it matters. */
type Owner = object;

interface Hint {
  owner: Owner;
  text: string;
  align: Align;
  anchor: Rect;
}

interface Menu {
  owner: object;
  anchor: Rect;
  width: number;
  /** `maxHeight` is the room left on the screen. */
  render(maxHeight: number): ReactNode;
  onClose(): void;
}

interface OverlayApi {
  showHint(owner: object, view: View | null, text: string, align: Align): void;
  hideHint(owner: object): void;
  /** The owner's hint is the one on screen; another control's hint may have replaced it. */
  showsHint(owner: object): boolean;
  openMenu(owner: object, view: View | null, menu: Pick<Menu, "width" | "render" | "onClose">): void;
  closeMenu(owner: object): void;
}

const OverlayContext = createContext<OverlayApi | null>(null);

/** Do not use it inside a modal: modals draw above this layer. */
export function useOverlay(): OverlayApi | null {
  return useContext(OverlayContext);
}

const EDGE = 8;
const HINT_WIDTH = 280;
const MENU_HEIGHT = 380;

export function OverlayRoot({ styles, children, style }: { styles: Styles; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const root = useRef<View | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [hint, setHint] = useState<Hint | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  /** Who asked last; a measurement that lands after the pointer left must not show anything. */
  const hintOwner = useRef<Owner | null>(null);

  const place = useCallback(async (view: View | null): Promise<Rect | null> => {
    const [base, anchor] = await Promise.all([measure(root.current), measure(view)]);
    if (!base || !anchor) return null;
    setSize({ width: base.width, height: base.height });
    return { ...anchor, x: anchor.x - base.x, y: anchor.y - base.y };
  }, []);

  const api = useMemo<OverlayApi>(
    () => ({
      showHint(owner, view, text, align) {
        hintOwner.current = owner;
        void place(view).then((anchor) => {
          if (anchor && hintOwner.current === owner) setHint({ owner, text, align, anchor });
        });
      },
      hideHint(owner) {
        if (hintOwner.current === owner) hintOwner.current = null;
        setHint((value) => (value?.owner === owner ? null : value));
      },
      showsHint: (owner) => hintOwner.current === owner,
      openMenu(owner, view, value) {
        void place(view).then((anchor) => {
          if (anchor) setMenu({ owner, anchor, ...value });
          else value.onClose();
        });
      },
      closeMenu(owner) {
        setMenu((value) => (value?.owner === owner ? null : value));
      },
    }),
    [place],
  );

  return (
    <OverlayContext.Provider value={api}>
      <View ref={root} style={[{ flex: 1 }, style]}>
        {children}
        {menu ? <MenuLayer styles={styles} menu={menu} size={size} /> : null}
        {hint && !menu ? <HintLayer styles={styles} hint={hint} size={size} /> : null}
      </View>
    </OverlayContext.Provider>
  );
}

function MenuLayer({ styles, menu, size }: { styles: Styles; menu: Menu; size: { width: number; height: number } }) {
  const { anchor } = menu;
  const width = Math.min(menu.width, size.width - EDGE * 2);
  const left = Math.max(EDGE, Math.min(anchor.x, size.width - width - EDGE));
  const below = size.height - (anchor.y + anchor.height) - EDGE * 2;
  const above = anchor.y - EDGE * 2;
  // Below unless it is cramped there and there is more room above.
  const down = below >= 200 || below >= above;
  const maxHeight = Math.max(120, Math.min(MENU_HEIGHT, down ? below : above));
  const vertical = down ? { top: anchor.y + anchor.height + 4 } : { bottom: size.height - anchor.y + 4 };
  return (
    <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, zIndex: 100 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="메뉴 닫기"
        style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
        onPress={menu.onClose}
      />
      <View
        accessibilityRole="menu"
        style={{
          position: "absolute",
          left,
          ...vertical,
          width,
          maxHeight,
          borderRadius: 8,
          backgroundColor: styles.colors.surface1,
          // No shadowColor: the platform's own (black) is right in light and dark themes alike.
          shadowOffset: { width: 0, height: 8 },
          shadowOpacity: 0.35,
          shadowRadius: 24,
          elevation: 12,
        }}
      >
        {/* Clips the list; on the outer view this would clip the shadow too. */}
        <View style={{ maxHeight, borderWidth: 1, borderColor: styles.colors.foregroundMuted, borderRadius: 8, overflow: "hidden" }}>{menu.render(maxHeight - 2)}</View>
      </View>
    </View>
  );
}

function HintLayer({ styles, hint, size }: { styles: Styles; hint: Hint; size: { width: number; height: number } }) {
  const { anchor, align } = hint;
  const overflowsRight = anchor.x + HINT_WIDTH + EDGE > size.width;
  const fromRight = align === "right" || (align === "auto" && overflowsRight);
  // A full-width box pushed to one side, so the hint is as wide as its text up to the limit.
  const left = fromRight ? EDGE : Math.max(EDGE, anchor.x);
  const right = fromRight ? Math.max(EDGE, size.width - (anchor.x + anchor.width)) : EDGE;
  const down = anchor.y + anchor.height + 96 < size.height;
  const vertical = down ? { top: anchor.y + anchor.height + 4 } : { bottom: size.height - anchor.y + 4 };
  return (
    <View pointerEvents="none" style={{ position: "absolute", left, right, ...vertical, alignItems: fromRight ? "flex-end" : "flex-start", zIndex: 110 }}>
      <View
        style={{
          maxWidth: HINT_WIDTH,
          paddingHorizontal: 8,
          paddingVertical: 5,
          borderRadius: 6,
          borderWidth: 1,
          borderColor: styles.colors.border,
          backgroundColor: styles.colors.surface2,
        }}
      >
        <Text style={{ color: styles.colors.foreground, fontSize: 12 }}>{hint.text}</Text>
      </View>
    </View>
  );
}
