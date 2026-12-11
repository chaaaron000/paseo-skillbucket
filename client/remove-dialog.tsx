import { useRpc } from "@getpaseo/plugin/client";
import { Modal, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Text, View } from "react-native";
import { bucketRemove } from "../shared/rpc.ts";
import { Button, errorText, type Styles } from "./ui.tsx";

/**
 * Confirms deleting skills from the bucket (`names: undefined` means all). Previews which ones
 * stay because some scope still reads them through a bucket link.
 */
export function RemoveDialog({
  styles,
  request,
  onClose,
}: {
  styles: Styles;
  request: { names?: string[] } | null;
  onClose(): void;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const remove = useRpc(bucketRemove);
  const preview = useQuery({
    queryKey: ["remove-preview", request?.names ?? "all"],
    queryFn: () => remove({ names: request?.names, dryRun: true }),
    enabled: request !== null,
    staleTime: 0,
  });
  const run = useMutation({
    mutationFn: () => remove({ names: request?.names }),
    onSuccess: ({ results }) => {
      const removed = results.filter((result) => result.status === "removed").length;
      const kept = results.filter((result) => result.status === "in-use").length;
      toast.show(`${removed}개를 버킷에서 삭제했습니다${kept ? ` · 배포 중인 ${kept}개는 남김` : ""}.`, { variant: "success" });
      onClose();
      void queryClient.invalidateQueries();
    },
    onError: (error) => toast.error(errorText(error)),
  });

  const results = preview.data?.results ?? [];
  const removable = results.filter((result) => result.status === "removed");
  const inUse = results.filter((result) => result.status === "in-use");
  return (
    <Modal title={request?.names ? "버킷에서 삭제" : "버킷 전체 비우기"} open={request !== null} onOpenChange={(open) => !open && onClose()}>
      <Modal.Content>
        <View style={{ gap: 8 }}>
          {preview.isLoading ? <Text style={styles.muted}>확인 중…</Text> : null}
          {preview.error ? <Text style={styles.danger}>{errorText(preview.error)}</Text> : null}
          {preview.data ? (
            <>
              <Text style={styles.text}>
                {removable.length}개를 버킷에서 삭제합니다. 하네스 폴더나 프로젝트는 건드리지 않고, 삭제한 폴더는 버킷의 .local/removed로 옮겨
                둡니다. 그 스킬의 배포 선언과 내 그룹 소속도 함께 지웁니다.
              </Text>
              {removable.length <= 20 ? <Text style={styles.muted}>{removable.map((result) => result.name).join(", ")}</Text> : null}
              {inUse.length ? (
                <View style={{ gap: 2 }}>
                  <Text style={styles.warning}>배포 중이라 남기는 스킬 {inUse.length}개 (먼저 배포를 해제하고 적용하세요)</Text>
                  {inUse.slice(0, 10).map((result) => (
                    <Text key={result.name} style={styles.muted}>
                      {result.name} — {result.usedAt?.join(", ")}
                    </Text>
                  ))}
                </View>
              ) : null}
              <View style={styles.row}>
                <Button
                  styles={styles}
                  variant="danger"
                  icon="Trash2"
                  label={run.isPending ? "삭제 중…" : `${removable.length}개 버킷에서 삭제`}
                  disabled={run.isPending || !removable.length}
                  onPress={() => run.mutate()}
                />
              </View>
            </>
          ) : null}
        </View>
      </Modal.Content>
    </Modal>
  );
}
