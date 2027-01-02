/**
 * 档案码运维脚本（手动运行，零依赖，复用 server/profile-api.mjs 的校验/原子写）。
 *
 * 写盘命令 `delete` / `purge` 与在线服务 `mm-profile-api` 的内存旧态冲突：服务运行中直接改盘，
 * 下一次在线写会把旧内存状态写回并覆盖（可能复活已删档案或丢更新）。
 * 因此执行 `delete` / `purge`（以及备份复制 store.json）前必须先停止 `mm-profile-api`，执行完再启动；
 * 不要在服务运行时执行写命令。`find` / `list` / `export` 只读，可在服务运行时使用（建议低峰）。
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  DEFAULT_STORE_PATH,
  computeCodeHmac,
  isValidCode,
  loadLeaderboards,
  loadProfileBests,
  loadProfileRecords,
  loadStore,
  normalizeCode,
  removeProfileRecordFiles,
  removeProfilesFromLeaderboards,
  snapshotByteLength,
  writeStoreAtomic,
} from '../server/profile-api.mjs';

const USAGE =
  '用法: node scripts/profile-ops.mjs <find <code>|list|delete <id>|export <id>|export-records --out <dir> [--profile <id>]|purge [--yes]> [--store <path>]（delete/purge/export-records --out 写盘前先停止 mm-profile-api）';

/**
 * 解析命令行参数：提取 `--store`（支持 `--store <path>` 与 `--store=<path>`），其余原样保留。
 * @param {string[]} argv
 * @returns {{ storePath: string, rest: string[] }}
 */
function parseArgs(argv) {
  let storePath = DEFAULT_STORE_PATH;
  const rest = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--store') {
      if (i + 1 >= argv.length) throw new Error('--store 需要路径');
      storePath = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--store=')) {
      const value = arg.slice('--store='.length);
      if (!value) throw new Error('--store 需要路径');
      storePath = value;
    } else {
      rest.push(arg);
    }
  }
  return { storePath, rest };
}

/**
 * `find <code>`：本地计算 HMAC 反查 profileId 并输出（不输出明文码/HMAC；需 PROFILE_CODE_PEPPER）。
 * @param {string[]} args
 * @param {string} storePath
 * @returns {Promise<void>}
 */
async function cmdFind(args, storePath) {
  if (args.length !== 1) throw new Error(USAGE);
  const pepper = process.env.PROFILE_CODE_PEPPER;
  if (typeof pepper !== 'string' || pepper.trim() === '') {
    throw new Error('缺少 PROFILE_CODE_PEPPER');
  }
  const code = normalizeCode(args[0]);
  if (!isValidCode(code)) throw new Error('档案码格式无效');
  const codeHmac = computeCodeHmac(pepper, code);
  const data = await loadStore(storePath);
  for (const [id, profile] of Object.entries(data.profiles)) {
    if (profile.code_hmac === codeHmac) {
      process.stdout.write(`${id}\n`);
      return;
    }
  }
  throw new Error('未找到档案');
}

/**
 * `list`：按 id 排序列出 id / 快照字节数 / updated_at（无码）。
 * @param {string[]} args
 * @param {string} storePath
 * @returns {Promise<void>}
 */
async function cmdList(args, storePath) {
  if (args.length !== 0) throw new Error(USAGE);
  const data = await loadStore(storePath);
  const entries = Object.entries(data.profiles).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  for (const [id, profile] of entries) {
    process.stdout.write(`${id}\t${snapshotByteLength(profile.snapshot)}\t${profile.updated_at}\n`);
  }
}

/**
 * `delete <id>`：原子删除指定档案（写盘；先停止 mm-profile-api）。
 * @param {string[]} args
 * @param {string} storePath
 * @returns {Promise<void>}
 */
async function cmdDelete(args, storePath) {
  if (args.length !== 1) throw new Error(USAGE);
  const id = args[0];
  const data = await loadStore(storePath);
  if (!Object.prototype.hasOwnProperty.call(data.profiles, id)) throw new Error('档案不存在');
  const profiles = { ...data.profiles };
  delete profiles[id];
  await writeStoreAtomic(storePath, { ...data, profiles });
  await removeProfileRecordFiles(storePath, id);
  await removeProfilesFromLeaderboards(storePath, [id]);
  process.stdout.write(`已删除 ${id}\n`);
}

/**
 * `export <id>`：只读输出指定档案的 snapshot 信封 JSON。
 * @param {string[]} args
 * @param {string} storePath
 * @returns {Promise<void>}
 */
async function cmdExport(args, storePath) {
  if (args.length !== 1) throw new Error(USAGE);
  const id = args[0];
  const data = await loadStore(storePath);
  if (!Object.prototype.hasOwnProperty.call(data.profiles, id)) throw new Error('档案不存在');
  process.stdout.write(`${JSON.stringify(data.profiles[id].snapshot)}\n`);
}

/**
 * `purge [--yes]`：列出并从 store 删除「从未 PUT 且创建超 30 天」的孤儿档案；无 `--yes` 拒绝删除。
 * 写盘；先停止 mm-profile-api。
 * @param {string[]} args
 * @param {string} storePath
 * @returns {Promise<void>}
 */
async function cmdPurge(args, storePath) {
  if (args.length > 1 || args.some((arg) => arg !== '--yes')) throw new Error(USAGE);
  const yes = args.includes('--yes');
  const data = await loadStore(storePath);
  const threshold = Date.now() - 30 * 24 * 60 * 60 * 1000;
  const candidates = Object.entries(data.profiles).filter(
    ([, profile]) => profile.updated_at === profile.created_at && Date.parse(profile.created_at) < threshold,
  );
  for (const [id, profile] of candidates) {
    process.stdout.write(`${id}\t${profile.created_at}\n`);
  }
  if (!yes) {
    throw new Error('拒绝删除：请核对候选档案并用 --yes 手动确认');
  }
  if (candidates.length === 0) {
    process.stdout.write('无匹配档案\n');
    return;
  }
  const profiles = { ...data.profiles };
  for (const [id] of candidates) delete profiles[id];
  await writeStoreAtomic(storePath, { ...data, profiles });
  const purgedIds = candidates.map(([id]) => id);
  for (const id of purgedIds) await removeProfileRecordFiles(storePath, id);
  await removeProfilesFromLeaderboards(storePath, purgedIds);
  process.stdout.write(`已清理 ${candidates.length} 条档案\n`);
}

/**
 * `export-records --out <dir> [--profile <id>]`：只读导出全部（或指定）档案的
 * profiles.json（快照，无 code_hmac）/ records.ndjson（逐局记录带 profileId）/ bests.json / leaderboards.json；
 * 写入导出目录前先停止 mm-profile-api（避免读在线内存尚未落盘的旧态，与 delete/purge 同口径）。
 * @param {string[]} args
 * @param {string} storePath
 * @returns {Promise<void>}
 */
async function cmdExportRecords(args, storePath) {
  let outDir = null;
  let onlyProfile = null;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--out') {
      if (i + 1 >= args.length) throw new Error(USAGE);
      outDir = args[i + 1];
      i += 1;
    } else if (arg.startsWith('--out=')) {
      outDir = arg.slice('--out='.length);
    } else if (arg === '--profile') {
      if (i + 1 >= args.length) throw new Error(USAGE);
      onlyProfile = args[i + 1];
      i += 1;
    } else if (arg.startsWith('--profile=')) {
      onlyProfile = arg.slice('--profile='.length);
    } else {
      throw new Error(USAGE);
    }
  }
  if (!outDir) throw new Error(USAGE);
  const data = await loadStore(storePath);
  if (onlyProfile && !Object.prototype.hasOwnProperty.call(data.profiles, onlyProfile)) {
    throw new Error('档案不存在');
  }
  const ids = Object.keys(data.profiles)
    .filter((id) => !onlyProfile || id === onlyProfile)
    .sort();
  await mkdir(outDir, { recursive: true });
  const profilesOut = {};
  const bestsOut = {};
  const recordsOut = [];
  let recordCount = 0;
  for (const id of ids) {
    const profile = data.profiles[id];
    profilesOut[id] = {
      schema_ver: profile.schema_ver,
      snapshot: profile.snapshot,
      rev: profile.rev,
      created_at: profile.created_at,
      updated_at: profile.updated_at,
    };
    const bests = await loadProfileBests(storePath, id);
    if (Object.keys(bests).length > 0) bestsOut[id] = bests;
    const records = await loadProfileRecords(storePath, id);
    for (const record of records) {
      recordsOut.push({ profileId: id, ...record });
      recordCount += 1;
    }
  }
  const boards = await loadLeaderboards(storePath);
  if (onlyProfile) {
    for (const board of Object.keys(boards)) {
      boards[board] = boards[board].filter((entry) => entry.profileId === onlyProfile);
    }
  }
  await writeFile(
    path.join(outDir, 'profiles.json'),
    JSON.stringify({ exportedAt: new Date().toISOString(), profiles: profilesOut }),
    'utf8',
  );
  await writeFile(path.join(outDir, 'bests.json'), JSON.stringify(bestsOut), 'utf8');
  await writeFile(path.join(outDir, 'records.ndjson'), recordsOut.map((entry) => JSON.stringify(entry)).join('\n') + (recordsOut.length > 0 ? '\n' : ''), 'utf8');
  await writeFile(path.join(outDir, 'leaderboards.json'), JSON.stringify({ version: 1, boards }), 'utf8');
  process.stdout.write(`已导出到 ${outDir}（档案 ${ids.length} 个 / 记录 ${recordCount} 条）\n`);
}

/**
 * 命令行入口：解析参数并分发 find/list/delete/export/purge。
 * @returns {Promise<void>}
 */
async function main() {
  const { storePath, rest } = parseArgs(process.argv.slice(2));
  const [command, ...args] = rest;
  switch (command) {
    case 'find':
      await cmdFind(args, storePath);
      break;
    case 'list':
      await cmdList(args, storePath);
      break;
    case 'delete':
      await cmdDelete(args, storePath);
      break;
    case 'export':
      await cmdExport(args, storePath);
      break;
    case 'export-records':
      await cmdExportRecords(args, storePath);
      break;
    case 'purge':
      await cmdPurge(args, storePath);
      break;
    default:
      throw new Error(USAGE);
  }
}

main().catch((err) => {
  console.error(err && err.message ? err.message : String(err));
  process.exitCode = 1;
});
