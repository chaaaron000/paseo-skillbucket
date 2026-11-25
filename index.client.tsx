import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import { Text } from "react-native";
import { bucketAttention } from "./shared/rpc.ts";
import { BucketScreen } from "./client/bucket-screen.tsx";
import { SkillsPanel } from "./client/workspace-panel.tsx";

/** The badge is optional; if it fails, the sidebar row must still render. */
class Quiet extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function AttentionBadge({ theme, refreshKey }: { theme: PluginTheme; refreshKey?: string }) {
  const getAttention = useRpc(bucketAttention);
  // A ref, so a new function identity per render cannot restart the polling effect.
  const rpc = useRef(getAttention);
  rpc.current = getAttention;
  const [counts, setCounts] = useState({ inbox: 0, pending: 0 });
  // Cheap (one scan of the global folders). Refreshes every minute, and when the screen opens or
  // closes, to catch skills other tools install meanwhile. Errors only hide the badge.
  useEffect(() => {
    let alive = true;
    const load = () =>
      rpc.current({}).then(
        (value) => alive && setCounts(value),
        () => undefined,
      );
    void load();
    const timer = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [refreshKey]);
  const { inbox, pending } = counts;
  const badge = [inbox ? `📥${inbox}` : "", pending ? `➕${pending}` : ""].filter(Boolean).join(" ");
  if (!badge) return null;
  return (
    <Text accessibilityLabel={`수신함 ${inbox}개, 적용 대기 ${pending}개`} style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
      {badge}
    </Text>
  );
}

function BucketItem({ currentScreen, openScreen, theme }: PluginSidebarItemProps) {
  return (
    <SidebarRow
      icon="PackageOpen"
      active={currentScreen?.screenId === "bucket"}
      onPress={() => openScreen({ screenId: "bucket" })}
      trailing={
        <Quiet>
          <AttentionBadge theme={theme} refreshKey={currentScreen?.screenId} />
        </Quiet>
      }
    />
  );
}

const KEYWORDS = ["skill", "skills", "bucket", "deploy", "스킬", "버킷", "배포"];

export default function contribute(client: PluginClientContext) {
  const removers = [
    client.addScreen({ id: "bucket", title: "Skill Bucket", Component: BucketScreen }),
    client.addSidebarHeaderItem({ id: "bucket", title: "Skill Bucket", Component: BucketItem }),
    client.addWorkspacePanel({ id: "skills", title: "Skills", icon: "PackageOpen", Component: SkillsPanel }),
    client.addCommandCenterItem({
      id: "open-bucket",
      title: "Skill Bucket 열기",
      icon: "PackageOpen",
      keywords: KEYWORDS,
      context: "global",
      onSelect({ openScreen }) {
        openScreen({ screenId: "bucket" });
      },
    }),
    client.addCommandCenterItem({
      id: "open-project-skills",
      title: "이 프로젝트의 스킬 배포",
      icon: "PackageOpen",
      keywords: KEYWORDS,
      context: "workspace",
      onSelect({ openPanel }) {
        openPanel("skills");
      },
    }),
  ];
  return () => {
    for (const remove of removers) remove();
  };
}
