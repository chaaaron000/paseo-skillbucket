import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { validRepoName } from "../shared/github.ts";

const run = promisify(execFile);

async function api(...args: string[]): Promise<string> {
  const { stdout } = await run("gh", ["api", "--hostname", "github.com", ...args], {
    windowsHide: true,
    timeout: 20_000,
    env: { ...process.env, GH_PROMPT_DISABLED: "1" },
  });
  return stdout.trim();
}

export async function githubAccount(request = api): Promise<string> {
  try {
    const login = await request("user", "--jq", ".login");
    if (!/^[A-Za-z0-9_-]+$/.test(login)) throw new Error();
    return login;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error("Paseo 호스트에 GitHub CLI(gh)를 설치하고 gh auth login을 실행하세요.");
    }
    throw new Error("GitHub 계정을 확인하지 못했습니다. 호스트의 네트워크와 gh auth login 상태를 확인하세요.");
  }
}

export async function createPrivateRepo(owner: string, name: string, request = api): Promise<string> {
  if (!validRepoName(name)) throw new Error("GitHub 저장소 이름을 확인하세요.");
  if ((await githubAccount(request)) !== owner) {
    throw new Error("GitHub 로그인 계정이 바뀌었습니다. 계정을 다시 확인하세요.");
  }
  const fullName = `${owner}/${name}`;
  let repo;
  try {
    const response = await request("user/repos", "--method", "POST", "--raw-field", `name=${name}`, "--field", "private=true");
    repo = JSON.parse(response);
  } catch (error) {
    // Never include the raw gh response or fall back to uploading into an existing repository.
    if (/HTTP 422|already exists/i.test(String((error as { stderr?: string }).stderr))) {
      throw new Error(`${fullName} 이름이 이미 사용 중이거나 유효하지 않습니다. 다른 이름을 입력하세요.`);
    }
    throw new Error(`${fullName} 생성 여부를 확인하지 못했습니다. GitHub에서 저장소와 생성 권한을 확인하세요.`);
  }
  if (repo?.private !== true || repo.full_name !== fullName) {
    throw new Error("대상 계정, 저장소 이름 또는 비공개 설정이 일치하지 않아 백업을 중단했습니다. GitHub에서 확인하세요.");
  }
  return `https://github.com/${fullName}.git`;
}
