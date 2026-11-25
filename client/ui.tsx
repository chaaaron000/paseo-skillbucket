import type { PluginTheme } from "@getpaseo/plugin";
import { useState, type ReactNode } from "react";
import { Pressable, ScrollView, Text, View, type StyleProp, type ViewStyle } from "react-native";

export function makeStyles(theme: PluginTheme, compact: boolean) {
  const c = theme.colors;
  return {
    colors: c,
    screen: { flex: 1, backgroundColor: c.surface0 },
    body: { padding: compact ? 12 : 20, gap: 16 },
    title: { color: c.foreground, fontSize: compact ? 18 : 20, fontWeight: "600" as const },
    heading: { color: c.foreground, fontSize: 15, fontWeight: "600" as const },
    text: { color: c.foreground },
    muted: { color: c.foregroundMuted, fontSize: 12 },
    danger: { color: c.statusDanger, fontSize: 12 },
    warning: { color: c.statusWarning, fontSize: 12 },
    success: { color: c.statusSuccess, fontSize: 12 },
    row: { flexDirection: "row" as const, alignItems: "center" as const, gap: 8, flexWrap: "wrap" as const },
    card: { borderWidth: 1, borderColor: c.border, borderRadius: 10, backgroundColor: c.surface1, padding: 12, gap: 8 },
    chip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: c.border },
    chipActive: { backgroundColor: c.accent, borderColor: c.accent },
    chipText: { color: c.foreground, fontSize: 13 },
    chipTextActive: { color: c.accentForeground, fontSize: 13 },
    button: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, backgroundColor: c.surface2 },
    buttonPrimary: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, backgroundColor: c.accent },
    buttonText: { color: c.foreground, fontSize: 13 },
    buttonPrimaryText: { color: c.accentForeground, fontSize: 13, fontWeight: "600" as const },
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
    gridRow: { flexDirection: "row" as const, borderBottomWidth: 1, borderColor: c.border, alignItems: "stretch" as const },
    nameCell: { width: compact ? 170 : 260, paddingVertical: 8, paddingRight: 8, gap: 2 },
    targetCell: { width: compact ? 96 : 140, paddingVertical: 8, alignItems: "center" as const, justifyContent: "center" as const },
    glyph: { fontSize: 18 },
  };
}
export type Styles = ReturnType<typeof makeStyles>;

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function Chip({ styles, label, active, onPress }: { styles: Styles; label: string; active: boolean; onPress(): void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={label}
      style={[styles.chip, active ? styles.chipActive : null]}
      onPress={onPress}
    >
      <Text style={active ? styles.chipTextActive : styles.chipText}>{label}</Text>
    </Pressable>
  );
}

export function Button({
  styles,
  label,
  onPress,
  primary,
  disabled,
}: {
  styles: Styles;
  label: string;
  onPress(): void;
  primary?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      style={[primary ? styles.buttonPrimary : styles.button, disabled ? { opacity: 0.4 } : null]}
      onPress={onPress}
    >
      <Text style={primary ? styles.buttonPrimaryText : styles.buttonText}>{label}</Text>
    </Pressable>
  );
}

/** A compact menu button: shows the current choice, opens the options below it. */
export function Dropdown<T extends string>({
  styles,
  value,
  options,
  onChange,
  accessibilityLabel,
}: {
  styles: Styles;
  value: T;
  options: { value: T; label: string; hint?: string }[];
  onChange(value: T): void;
  accessibilityLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((option) => option.value === value);
  return (
    <View style={{ zIndex: open ? 20 : 1 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ expanded: open }}
        style={styles.button}
        onPress={() => setOpen(!open)}
      >
        <Text style={styles.buttonText}>{current?.label ?? value} ▾</Text>
      </Pressable>
      {open ? (
        <View
          accessibilityRole="menu"
          style={{
            position: "absolute",
            top: 38,
            left: 0,
            minWidth: 220,
            maxHeight: 360,
            borderWidth: 1,
            borderColor: styles.colors.border,
            borderRadius: 8,
            backgroundColor: styles.colors.surface1,
            paddingVertical: 4,
            zIndex: 20,
          }}
        >
          <ScrollView>
            {options.map((option) => (
              <Pressable
                key={option.value}
                accessibilityRole="menuitem"
                accessibilityState={{ selected: option.value === value }}
                accessibilityLabel={option.label}
                style={{ paddingHorizontal: 12, paddingVertical: 8, backgroundColor: option.value === value ? styles.colors.surface2 : undefined }}
                onPress={() => {
                  setOpen(false);
                  onChange(option.value);
                }}
              >
                <Text style={styles.text}>{option.label}</Text>
                {option.hint ? <Text style={styles.muted}>{option.hint}</Text> : null}
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
}

/**
 * A pressable with a hint that appears on mouse hover, or on long press on touch screens.
 * The hint floats below the control and does not move the layout.
 */
export function HintPressable({
  styles,
  hint,
  children,
  onPress,
  style,
  accessibilityRole = "button",
  accessibilityLabel,
  accessibilityState,
}: {
  styles: Styles;
  hint: string;
  children: ReactNode;
  onPress(): void;
  style?: StyleProp<ViewStyle>;
  accessibilityRole?: "button" | "checkbox";
  accessibilityLabel: string;
  accessibilityState?: { checked?: boolean; selected?: boolean };
}) {
  const [shown, setShown] = useState(false);
  return (
    <View style={{ zIndex: shown ? 30 : 0 }}>
      <Pressable
        accessibilityRole={accessibilityRole}
        accessibilityLabel={`${accessibilityLabel}. ${hint}`}
        accessibilityState={accessibilityState}
        style={style}
        onPress={onPress}
        onHoverIn={() => setShown(true)}
        onHoverOut={() => setShown(false)}
        onLongPress={() => setShown(true)}
        onPressOut={() => setShown(false)}
      >
        {children}
      </Pressable>
      {shown ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: "100%",
            left: 0,
            marginTop: 4,
            minWidth: 160,
            maxWidth: 280,
            paddingHorizontal: 8,
            paddingVertical: 5,
            borderRadius: 6,
            borderWidth: 1,
            borderColor: styles.colors.border,
            backgroundColor: styles.colors.surface2,
            zIndex: 30,
          }}
        >
          <Text style={{ color: styles.colors.foreground, fontSize: 12 }}>{hint}</Text>
        </View>
      ) : null}
    </View>
  );
}

/** Remembered per key for as long as the app runs, so leaving a screen and coming back keeps it. */
const rememberedSets = new Map<string, Set<string>>();

/**
 * A set of ids (open tree nodes, folded sections) that outlives the component: state kept in a
 * component resets whenever the user navigates away and back.
 */
export function useRememberedSet(key: string): [Set<string>, (next: Set<string>) => void] {
  const [value, setValue] = useState<Set<string>>(() => rememberedSets.get(key) ?? new Set());
  const update = (next: Set<string>) => {
    rememberedSets.set(key, next);
    setValue(next);
  };
  return [value, update];
}

/** One remembered flag, for a single foldable section. */
export function useRememberedFlag(key: string, initial: boolean): [boolean, (next: boolean) => void] {
  const [set, setSet] = useRememberedSet(`flag:${key}`);
  const value = set.has("set") ? set.has("on") : initial;
  return [value, (next: boolean) => setSet(new Set(next ? ["set", "on"] : ["set"]))];
}
