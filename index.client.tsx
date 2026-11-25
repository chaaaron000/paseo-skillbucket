import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { BucketScreen } from "./client/bucket-screen.tsx";

function BucketItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return (
    <SidebarRow
      icon="PackageOpen"
      active={currentScreen?.screenId === "bucket"}
      onPress={() => openScreen({ screenId: "bucket" })}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  const removers = [
    client.addScreen({ id: "bucket", title: "Skill Bucket", Component: BucketScreen }),
    client.addSidebarHeaderItem({ id: "bucket", title: "Skill Bucket", Component: BucketItem }),
    client.addCommandCenterItem({
      id: "open-bucket",
      title: "Skill Bucket 열기",
      icon: "PackageOpen",
      context: "global",
      onSelect({ openScreen }) {
        openScreen({ screenId: "bucket" });
      },
    }),
  ];
  return () => {
    for (const remove of removers) remove();
  };
}
