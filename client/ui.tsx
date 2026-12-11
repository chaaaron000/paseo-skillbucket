import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, Loading, ScrollView, TextInput, copyText, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { Pressable, Text, View, type StyleProp, type ViewStyle } from "react-native";
import type { NameSet } from "../shared/types.ts";
import type { Tone } from "./labels.ts";
import { useOverlay, type Align } from "./overlay.tsx";

export function makeStyles(theme: PluginTheme, compact: boolean) {
  const c = theme.colors;
  return {
    colors: c,
    screen: { flex: 1, backgroundColor: c.surface0 },
    body: { padding: compact ? 12 : 16, gap: compact ? 12 : 10 },
    title: { color: c.foreground, fontSize: compact ? 18 : 20, fontWeight: "600" as const },
    heading: { color: c.foreground, fontSize: 15, fontWeight: "600" as const },
    label: { color: c.foregroundMuted, fontSize: 12, fontWeight: "600" as const },
    text: { color: c.foreground },
    muted: { color: c.foregroundMuted, fontSize: 12 },
    danger: { color: c.statusDanger, fontSize: 12 },
    warning: { color: c.statusWarning, fontSize: 12 },
    success: { color: c.statusSuccess, fontSize: 12 },
    accent: { color: c.accent, fontSize: 12 },
    row: { flexDirection: "row" as const, alignItems: "center" as const, gap: 8, flexWrap: "wrap" as const },
    /** A row that keeps to one line; its flexible child truncates. */
    line: { flexDirection: "row" as const, alignItems: "center" as const, gap: 8 },
    /** A framed block on a screen. Inside a modal use `section`: the modal is already the frame. */
    card: { borderWidth: 1, borderColor: c.border, borderRadius: 10, backgroundColor: c.surface1, padding: 12, gap: 8 },
    /** A block inside a modal, set off from the one above by a line. */
    section: { borderTopWidth: 1, borderColor: c.border, paddingTop: 14, gap: 8 },
    input: {
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 8,
      color: c.foreground,
      backgroundColor: c.surface0,
      minWidth: compact ? 200 : 320,
    },
  };
}
type StyleFactory = typeof makeStyles;
export type Styles = ReturnType<StyleFactory>;

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function toneColor(styles: Styles, tone: Tone): string {
  const c = styles.colors;
  return { muted: c.foregroundMuted, accent: c.accent, success: c.statusSuccess, warning: c.statusWarning, danger: c.statusDanger }[tone];
}

export function ToneIcon({ styles, name, tone = "muted", size = 14 }: { styles: Styles; name: string; tone?: Tone; size?: number }) {
  return <Icon name={name} size={size} color={toneColor(styles, tone)} />;
}

export type ButtonVariant = "default" | "primary" | "ghost" | "danger";

/** primary: the one thing to do here. danger: takes something away. ghost: secondary, unframed. */
export function Button({
  styles,
  label,
  onPress,
  variant = "default",
  size = "md",
  icon,
  disabled,
  accessibilityLabel,
}: {
  styles: Styles;
  label: string;
  onPress(): void;
  variant?: ButtonVariant;
  size?: "sm" | "md";
  /** Lucide icon name. */
  icon?: string;
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  const [hovered, setHovered] = useState(false);
  const c = styles.colors;
  const look = {
    default: { backgroundColor: c.surface2, borderColor: hovered ? c.foregroundMuted : c.border, color: c.foreground },
    primary: { backgroundColor: c.accent, borderColor: c.accent, color: c.accentForeground },
    ghost: { backgroundColor: hovered ? c.surface2 : undefined, borderColor: undefined, color: hovered ? c.foreground : c.foregroundMuted },
    danger: { backgroundColor: hovered ? c.surface2 : undefined, borderColor: c.statusDanger, color: c.statusDanger },
  }[variant];
  const small = size === "sm";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: small ? 5 : 6,
        paddingHorizontal: (small ? 8 : 12) + (look.borderColor ? 0 : 1),
        paddingVertical: (small ? 4 : 7) + (look.borderColor ? 0 : 1),
        borderRadius: small ? 6 : 8,
        borderWidth: look.borderColor ? 1 : 0,
        borderColor: look.borderColor,
        backgroundColor: look.backgroundColor,
        opacity: disabled ? 0.4 : pressed || (hovered && variant === "primary") ? 0.85 : 1,
      })}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
    >
      {icon ? <Icon name={icon} size={small ? 13 : 15} color={look.color} /> : null}
      <Text numberOfLines={1} style={{ color: look.color, fontSize: small ? 12 : 13, fontWeight: variant === "primary" ? "600" : "400" }}>
        {label}
      </Text>
    </Pressable>
  );
}

/** A small count or state next to a name. */
export function Badge({ styles, label, tone = "muted", icon }: { styles: Styles; label: string; tone?: Tone; icon?: string }) {
  const color = toneColor(styles, tone);
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 3,
        flexShrink: 0,
        paddingHorizontal: 6,
        paddingVertical: 1,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: tone === "muted" || tone === "success" ? styles.colors.border : color,
        backgroundColor: styles.colors.surface2,
      }}
    >
      {icon ? <Icon name={icon} size={10} color={color} /> : null}
      <Text numberOfLines={1} style={{ color, fontSize: 11 }}>
        {label}
      </Text>
    </View>
  );
}

export function Chevron({ styles, open }: { styles: Styles; open: boolean }) {
  return <Icon name={open ? "ChevronDown" : "ChevronRight"} size={14} color={styles.colors.foregroundMuted} />;
}

/** The box of a checkbox; the row around it is the control. */
export function CheckMark({ styles, state }: { styles: Styles; state: "on" | "off" | "mixed" }) {
  const name = { on: "SquareCheck", off: "Square", mixed: "SquareMinus" }[state];
  return <Icon name={name} size={16} color={state === "off" ? styles.colors.foregroundMuted : styles.colors.accent} />;
}

export function RadioMark({ styles, on }: { styles: Styles; on: boolean }) {
  return <Icon name={on ? "CircleDot" : "Circle"} size={16} color={on ? styles.colors.accent : styles.colors.foregroundMuted} />;
}

/** A framed message with an icon, for something the user should know before going on. */
export function Notice({ styles, tone, title, icon = "TriangleAlert", children }: { styles: Styles; tone: Tone; title: string; icon?: string; children?: ReactNode }) {
  const color = toneColor(styles, tone);
  return (
    <View
      accessibilityRole={tone === "danger" || tone === "warning" ? "alert" : undefined}
      style={{ borderWidth: 1, borderRadius: 8, padding: 10, gap: 6, borderColor: color, backgroundColor: styles.colors.surface2 }}
    >
      <View style={[styles.line, { gap: 6 }]}>
        <Icon name={icon} size={15} color={color} />
        <Text style={{ color, fontSize: 13, fontWeight: "600", flexShrink: 1 }}>{title}</Text>
      </View>
      {children}
    </View>
  );
}

/** A line of text led by an icon, e.g. one action or one problem in a list. */
export function IconLine({ styles, icon, tone = "muted", children }: { styles: Styles; icon: string; tone?: Tone; children: ReactNode }) {
  return (
    <View style={[styles.line, { alignItems: "flex-start" as const, gap: 6 }]}>
      <View style={{ paddingTop: 2 }}>
        <ToneIcon styles={styles} name={icon} tone={tone} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>{children}</View>
    </View>
  );
}

/** The host's loading state in a box of its own: `Loading` fills whatever holds it. */
export function LoadingBlock({ minHeight = 160 }: { minHeight?: number }) {
  return (
    <View style={{ flex: 1, minHeight }}>
      <Loading />
    </View>
  );
}

/** A section heading; with `onPress` it folds. `trailing` sits at the right edge. */
export function SectionHeader({
  styles,
  label,
  count,
  tone = "muted",
  open,
  onPress,
  trailing,
}: {
  styles: Styles;
  label: string;
  count?: string | number;
  tone?: Tone;
  open?: boolean;
  onPress?(): void;
  trailing?: ReactNode;
}) {
  const heading = (
    <View style={[styles.line, { gap: 6 }]}>
      {onPress ? <Chevron styles={styles} open={Boolean(open)} /> : null}
      <Text style={styles.label} numberOfLines={1}>
        {label}
      </Text>
      {count === undefined ? null : <Badge styles={styles} label={String(count)} tone={tone} />}
    </View>
  );
  return (
    <View style={[styles.row, { justifyContent: "space-between" as const, paddingTop: 8, paddingBottom: 2 }]}>
      {onPress ? (
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: Boolean(open) }} accessibilityLabel={`${label} ${open ? "접기" : "펼치기"}`} hitSlop={4} onPress={onPress}>
          {heading}
        </Pressable>
      ) : (
        heading
      )}
      {trailing}
    </View>
  );
}

/** A search field with a clear button. */
export function SearchInput({
  styles,
  value,
  onChange,
  placeholder,
  accessibilityLabel,
  autoFocus,
  onEscape,
}: {
  styles: Styles;
  value: string;
  onChange(value: string): void;
  placeholder: string;
  accessibilityLabel: string;
  autoFocus?: boolean;
  onEscape?(): void;
}) {
  // The frame shows focus; the field's own outline would sit inside it.
  const [focused, setFocused] = useState(false);
  return (
    <View
      style={[
        styles.line,
        { flex: 1, minWidth: 0, gap: 6, borderWidth: 1, borderColor: focused ? styles.colors.accent : styles.colors.border, borderRadius: 8, paddingHorizontal: 8, backgroundColor: styles.colors.surface0 },
      ]}
    >
      <ToneIcon styles={styles} name="Search" />
      <TextInput
        accessibilityLabel={accessibilityLabel}
        placeholder={placeholder}
        placeholderTextColor={styles.colors.foregroundMuted}
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus={autoFocus}
        style={{ flex: 1, minWidth: 0, paddingVertical: 6, color: styles.colors.foreground, outlineWidth: 0, outlineStyle: "solid" }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        value={value}
        onChangeText={onChange}
        onKeyPress={(event) => {
          if (event.nativeEvent.key !== "Escape") return;
          if (value) onChange("");
          else onEscape?.();
        }}
      />
      {value ? (
        <Pressable accessibilityRole="button" accessibilityLabel="검색어 지우기" hitSlop={8} onPress={() => onChange("")}>
          <ToneIcon styles={styles} name="X" />
        </Pressable>
      ) : null}
    </View>
  );
}

/** Opens or folds every node of a tree at once. */
export function ExpandAllButton({ styles, expanded, disabled, onPress }: { styles: Styles; expanded: boolean; disabled?: boolean; onPress(): void }) {
  return (
    <Button
      styles={styles}
      size="sm"
      variant="ghost"
      disabled={disabled}
      icon={expanded ? "ChevronsDownUp" : "ChevronsUpDown"}
      label={expanded ? "모두 접기" : "모두 펼치기"}
      onPress={onPress}
    />
  );
}

export interface DropdownOption<T = string> {
  value: T;
  label: string;
  hint?: string;
  badges?: { label: string; tone: Tone }[];
}

const MENU_WIDTH = 340;

interface DropdownProps<T extends string> {
  styles: Styles;
  value: T;
  options: DropdownOption<T>[];
  onChange(value: T): void;
  accessibilityLabel: string;
  /** Lucide icon before the current choice. */
  icon?: string;
  /** Offers a filter field, for long lists. */
  searchable?: boolean;
  searchPlaceholder?: string;
}

/** A compact menu button: shows the current choice; a press outside the open menu closes it. */
export function Dropdown<T extends string>(props: DropdownProps<T>) {
  const { styles, value, options, accessibilityLabel, icon, searchable } = props;
  const overlay = useOverlay();
  const owner = useRef({}).current;
  const trigger = useRef<View | null>(null);
  const [open, setOpen] = useState(false);
  const latest = useRef(props);
  latest.current = props;
  const current = options.find((option) => option.value === value);

  const close = () => {
    setOpen(false);
    overlay?.closeMenu(owner);
  };
  useEffect(() => () => overlay?.closeMenu(owner), [overlay, owner]);

  const show = () => {
    if (!overlay) return;
    setOpen(true);
    overlay.openMenu(owner, trigger.current, {
      width: MENU_WIDTH,
      onClose: close,
      render: (maxHeight) => (
        <DropdownMenu
          {...latest.current}
          maxHeight={maxHeight}
          onClose={close}
          onChange={(next: T) => {
            close();
            latest.current.onChange(next);
          }}
        />
      ),
    });
  };
  return (
    <Pressable
      ref={trigger}
      accessibilityRole="button"
      accessibilityLabel={`${accessibilityLabel}: ${current?.label ?? value}`}
      accessibilityState={{ expanded: open }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: open ? styles.colors.accent : styles.colors.border,
        backgroundColor: styles.colors.surface2,
        flexShrink: 1,
        maxWidth: 260,
      }}
      onPress={open ? close : show}
    >
      {icon ? <ToneIcon styles={styles} name={icon} /> : null}
      <Text numberOfLines={1} style={{ color: styles.colors.foreground, fontSize: 13, flexShrink: 1 }}>
        {current?.label ?? value}
      </Text>
      <ToneIcon styles={styles} name="ChevronDown" />
    </Pressable>
  );
}

function DropdownMenu<T extends string>({
  styles,
  value,
  options,
  onChange,
  onClose,
  searchable,
  searchPlaceholder = "검색",
  maxHeight,
}: DropdownProps<T> & { onClose(): void; maxHeight: number }) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const shown = options.filter((option) => !needle || option.label.toLowerCase().includes(needle) || option.hint?.toLowerCase().includes(needle));
  return (
    <View style={{ maxHeight }}>
      {searchable ? (
        <View style={{ padding: 6, flexDirection: "row", borderBottomWidth: 1, borderColor: styles.colors.border }}>
          <SearchInput styles={styles} autoFocus value={query} onChange={setQuery} placeholder={searchPlaceholder} accessibilityLabel={searchPlaceholder} onEscape={onClose} />
        </View>
      ) : null}
      <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingVertical: 4 }} keyboardShouldPersistTaps="handled">
        {shown.map((option) => (
          <MenuItem
            key={option.value}
            styles={styles}
            option={option}
            selected={option.value === value}
            hintLines={searchable ? 1 : 3}
            onPress={() => onChange(option.value)}
          />
        ))}
        {shown.length ? null : <Text style={[styles.muted, { padding: 12 }]}>일치하는 항목이 없습니다.</Text>}
      </ScrollView>
    </View>
  );
}

function MenuItem({
  styles,
  option,
  selected,
  hintLines,
  onPress,
}: {
  styles: Styles;
  option: DropdownOption;
  selected: boolean;
  hintLines: number;
  onPress(): void;
}) {
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      accessibilityRole="menuitem"
      accessibilityState={{ selected }}
      accessibilityLabel={option.label}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        marginHorizontal: 4,
        paddingHorizontal: 8,
        paddingVertical: 7,
        borderRadius: 6,
        backgroundColor: hovered || pressed ? styles.colors.surface2 : undefined,
      })}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
    >
      <View style={{ width: 14 }}>{selected ? <ToneIcon styles={styles} name="Check" tone="accent" /> : null}</View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[styles.text, selected ? { fontWeight: "600" as const } : null]} numberOfLines={1}>
          {option.label}
        </Text>
        {option.hint ? (
          <Text style={styles.muted} numberOfLines={hintLines}>
            {option.hint}
          </Text>
        ) : null}
      </View>
      {option.badges?.map((badge) => <Badge key={badge.label} styles={styles} label={badge.label} tone={badge.tone} />)}
    </Pressable>
  );
}

/** How long a hint opened by a press stays when no pointer is there to leave it. */
const PINNED_MS = 6000;

/**
 * A pressable with a hint that appears on mouse hover, or on long press on touch screens. The hint
 * is drawn by the screen's overlay, so it neither moves the layout nor runs off the screen;
 * `align="right"` makes it grow leftwards from the control's right edge. Without `onPress` a press
 * or tap shows the hint and another one hides it.
 */
export function HintPressable({
  styles,
  hint,
  children,
  onPress,
  style,
  align = "auto",
  disabled,
  accessibilityRole = "button",
  accessibilityLabel,
  accessibilityState,
}: {
  styles: Styles;
  hint: string;
  children: ReactNode;
  /** Absent: the control only explains itself. */
  onPress?(): void;
  style?: StyleProp<ViewStyle>;
  align?: Align;
  disabled?: boolean;
  accessibilityRole?: "button" | "checkbox";
  accessibilityLabel: string;
  accessibilityState?: { checked?: boolean; selected?: boolean; expanded?: boolean };
}) {
  const overlay = useOverlay();
  const owner = useRef({}).current;
  const view = useRef<View | null>(null);
  const [hovered, setHovered] = useState(false);
  /** Set while a press holds the hint open; the timer closes it where nothing hovers out. */
  const pinned = useRef<Timer | null>(null);
  const unpin = () => {
    if (pinned.current) clearTimeout(pinned.current);
    pinned.current = null;
  };
  const show = () => {
    if (hint) overlay?.showHint(owner, view.current, hint, align);
  };
  const hide = () => {
    unpin();
    overlay?.hideHint(owner);
  };
  const togglePinned = () => {
    if (pinned.current && overlay?.showsHint(owner)) return hide();
    unpin();
    pinned.current = setTimeout(hide, PINNED_MS);
    show();
  };
  // A row that disappears under the pointer gets no hover-out.
  useEffect(
    () => () => {
      if (pinned.current) clearTimeout(pinned.current);
      overlay?.hideHint(owner);
    },
    [overlay, owner],
  );
  return (
    <Pressable
      ref={view}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={hint ? `${accessibilityLabel}. ${hint}` : accessibilityLabel}
      accessibilityState={accessibilityState}
      disabled={disabled}
      style={[style, hovered && onPress ? { backgroundColor: styles.colors.surface2 } : null, disabled ? { opacity: 0.4 } : null]}
      onPress={() => {
        if (!onPress) return togglePinned();
        hide();
        onPress();
      }}
      onHoverIn={() => {
        setHovered(true);
        show();
      }}
      onHoverOut={() => {
        setHovered(false);
        // A pinned hint outlives the pointer: a press or its timer closes it.
        if (!pinned.current) hide();
      }}
      onLongPress={onPress ? show : undefined}
      onPressOut={onPress ? hide : undefined}
    >
      {children}
    </Pressable>
  );
}

type Timer = ReturnType<TimerFactory>;
type TimerFactory = typeof setTimeout;

/** Width of the action column at the right edge of every row, so actions line up across rows. */
export const ACTION_WIDTH = 28;

/** An icon-only action that fills the action column. */
export function IconButton({
  styles,
  icon,
  tone = "muted",
  label,
  hint,
  onPress,
  align = "right",
}: {
  styles: Styles;
  icon: string;
  tone?: Tone;
  label: string;
  hint: string;
  onPress(): void;
  align?: Align;
}) {
  return (
    <HintPressable
      styles={styles}
      accessibilityLabel={label}
      hint={hint}
      align={align}
      style={{ width: ACTION_WIDTH, height: 26, alignItems: "center", justifyContent: "center", borderRadius: 6, flexShrink: 0 }}
      onPress={onPress}
    >
      <ToneIcon styles={styles} name={icon} tone={tone} size={15} />
    </HintPressable>
  );
}

/** Copies a path (or other text) and says so. */
export function CopyButton({ styles, text, label, align = "right" }: { styles: Styles; text: string; label: string; align?: Align }) {
  const toast = useToast();
  return (
    <HintPressable
      styles={styles}
      accessibilityLabel={label}
      hint={label}
      align={align}
      style={{ width: 22, height: 20, alignItems: "center", justifyContent: "center", borderRadius: 5, flexShrink: 0 }}
      onPress={() => {
        copyText(text).then(
          () => toast.show(`복사했습니다: ${text}`, { variant: "success" }),
          () => toast.error("클립보드에 복사하지 못했습니다."),
        );
      }}
    >
      <ToneIcon styles={styles} name="Copy" size={12} />
    </HintPressable>
  );
}

/** Title of a view that replaced a modal's content, with the way back. */
export function SubViewHeader({ styles, title, onBack }: { styles: Styles; title: string; onBack(): void }) {
  return (
    <View style={styles.line}>
      <Button styles={styles} size="sm" variant="ghost" icon="ArrowLeft" label="뒤로" onPress={onBack} />
      <Text style={[styles.heading, { flex: 1, minWidth: 0 }]} numberOfLines={1}>
        {title}
      </Text>
    </View>
  );
}

// ---- Remembered state -------------------------------------------------------------------

/**
 * Kept per key for as long as the app runs, and shared by every component using the key: state
 * kept in a component resets whenever the user navigates away and back.
 */
const remembered = new Map<string, unknown>();
const watchers = new Map<string, Set<() => void>>();

export function useRememberedValue<T>(key: string, initial: T): [T, (next: T | ((previous: T) => T)) => void] {
  const [, rerender] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    const set = watchers.get(key) ?? new Set();
    set.add(rerender);
    watchers.set(key, set);
    return () => void set.delete(rerender);
  }, [key]);
  const read = () => (remembered.has(key) ? (remembered.get(key) as T) : initial);
  const update = (next: T | ((previous: T) => T)) => {
    // From the store, not from this render: several updates may land before the next one.
    remembered.set(key, typeof next === "function" ? (next as (previous: T) => T)(read()) : next);
    for (const watcher of watchers.get(key) ?? []) watcher();
  };
  return [read(), update];
}

const EMPTY: NameSet = new Set();

/** A remembered set of ids, such as open tree nodes. */
export function useRememberedSet(key: string): [NameSet, (next: NameSet) => void] {
  const [value, setValue] = useRememberedValue<NameSet>(`set:${key}`, EMPTY);
  return [value, setValue];
}

/** One remembered flag, for a single foldable section. */
export function useRememberedFlag(key: string, initial: boolean): [boolean, (next: boolean) => void] {
  const [value, setValue] = useRememberedValue(`flag:${key}`, initial);
  return [value, setValue];
}

/**
 * Open/closed state of a tree's nodes. `defaultOpen` applies to nodes the user has not touched, so
 * it may change with how much there is to show without undoing the user's choices.
 */
export function useFolds(key: string, defaultOpen: boolean) {
  const [touched, setTouched] = useRememberedValue<ReadonlyMap<string, boolean>>(`folds:${key}`, NO_FOLDS);
  const isOpen = (id: string) => touched.get(id) ?? defaultOpen;
  return {
    isOpen,
    toggle: (id: string) => setTouched((previous) => new Map([...previous, [id, !(previous.get(id) ?? defaultOpen)]])),
    setAll: (ids: string[], open: boolean) => setTouched((previous) => new Map([...previous, ...ids.map((id) => [id, open] as const)])),
  };
}
const NO_FOLDS: ReadonlyMap<string, boolean> = new Map();
