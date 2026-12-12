import { useState } from "react";
import { Text, View } from "react-native";
import { Button, type Styles } from "./ui.tsx";

/** No job starts until the user accepts the downloader and its source. */
export function useDownloadConfirmation(styles: Styles) {
  const [request, setRequest] = useState<{ detail: string; run(): void } | null>(null);
  const ask = (detail: string, run: () => void) => setRequest({ detail, run });
  const prompt = request ? (
    <View style={styles.card}>
      <Text style={styles.heading}>원격 스킬 다운로드</Text>
      <Text style={styles.text}>{request.detail}</Text>
      <Text style={styles.muted}>
        이번 플러그인 실행 중 처음 받을 때 npm에서 skills@1.9.0과 의존성을 호스트 임시 폴더에 설치합니다.
        이 도구를 실행해 스킬을 임시 폴더로 받습니다. 신뢰하는 소스만 사용하세요.
      </Text>
      <View style={styles.row}>
        <Button styles={styles} variant="primary" label="동의하고 다운로드" onPress={() => {
          setRequest(null);
          request.run();
        }} />
        <Button styles={styles} label="취소" onPress={() => setRequest(null)} />
      </View>
    </View>
  ) : null;
  return { ask, prompt };
}
