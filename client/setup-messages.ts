import { defineTranslations } from "@getpaseo/plugin/client";

export const setupMessages = defineTranslations({
  resources: {
    en: {
      intro: "Collect your agent skills in one folder. Choose which skills to use globally or in each project.",
      newBucket: "Start with a new bucket",
      location: "Skill Bucket will store your original skills and deployment settings here.",
      create: "Create bucket",
      restoreTitle: "Restore from Git",
      restoreHint: "Clone an existing bucket, then review and apply its deployments on this computer.",
      remote: "Remote repository URL",
      restore: "Restore",
      restoring: "Restoring…",
      restored: "Bucket restored. Review the pending changes in the deployment pane.",
    },
    ko: {
      intro: "에이전트 스킬을 한곳에 모으고 전역 또는 프로젝트별로 사용할 스킬을 선택하세요.",
      newBucket: "새 버킷으로 시작",
      location: "스킬 원본과 배포 설정을 이 폴더에 저장합니다.",
      create: "버킷 만들기",
      restoreTitle: "Git에서 버킷 복원",
      restoreHint: "백업해 둔 버킷을 받은 뒤 이 PC에 배포할 내용을 확인하고 적용하세요.",
      remote: "복원할 원격 저장소 URL",
      restore: "복원",
      restoring: "받는 중…",
      restored: "버킷을 복원했습니다. 배포 패널에서 적용할 내용을 확인하세요.",
    },
  },
});
