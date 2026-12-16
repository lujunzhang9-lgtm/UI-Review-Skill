import { createHash } from 'node:crypto';
import { open, readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';

const MAX_BYTES = 5 * 1024 * 1024;
const isText = (v) => typeof v === 'string' && v.trim().length > 0;
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * Importer validates the shape of a user/agent-supplied Figma MCP response.
 * It cannot independently authenticate the response, file key, or origin.
 */
export async function importFigmaEvidence(inputPath, outputPath, expectedFileKey, expectedNodeId) {
  if (!isText(inputPath) || !isText(outputPath)) throw new Error('需要输入和输出文件');
  if (!/^[A-Za-z0-9]{10,128}$/.test(expectedFileKey || '')) throw new Error('无效的预期 fileKey');
  if (!/^(?:I)?[0-9]+:[0-9]+(?:;[0-9]+:[0-9]+)*$/.test(expectedNodeId || '')) throw new Error('无效的预期 nodeId');
  const info = await stat(inputPath);
  if (!info.isFile() || info.size < 1 || info.size > MAX_BYTES) throw new Error('输入文件不存在、为空或超过大小限制');
  const bytes = await readFile(inputPath);
  if (bytes.length > MAX_BYTES) throw new Error('输入超过大小限制');
  let data;
  try { data = JSON.parse(bytes.toString('utf8')); } catch { throw new Error('输入不是有效 JSON'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('输入必须是 JSON 对象');
  if (data.fileKey !== expectedFileKey) throw new Error('文件 key 与预期不一致');
  if (data.nodeId !== expectedNodeId) throw new Error('节点 ID 与预期不一致');
  if (!isText(data.readAt) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(data.readAt) || !Number.isFinite(Date.parse(data.readAt))) throw new Error('缺少有效的 UTC 读取时间');
  const raw = data.response;
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.nodes)) throw new Error('缺少 MCP 响应 nodes 数组');
  if (raw.readAt !== data.readAt) throw new Error('读取时间与 MCP 响应不一致');
  const nodes = raw.nodes.filter((node) => node && node.id === expectedNodeId);
  if (nodes.length !== 1) throw new Error('MCP 响应中找不到唯一的目标节点');
  const node = nodes[0];
  if (!isText(node.type) || !isText(node.name)) throw new Error('目标节点缺少类型或名称');
  const basicAttributes = ['width', 'height', 'x', 'y', 'absoluteBoundingBox', 'fills', 'fontName', 'fontSize', 'lineHeight'];
  if (!basicAttributes.some((field) => Object.hasOwn(node, field) && node[field] !== null)) throw new Error('目标节点缺少属性数据');
  if (data.versionId !== null && data.versionId !== undefined && !isText(data.versionId)) throw new Error('无效的版本标识');
  const missingFields = basicAttributes.filter((field) => !Object.hasOwn(node, field) || node[field] === null);
  const result = {
    schemaVersion: 1,
    source: {
      type: 'operator_imported_figma_mcp',
      authenticated: false,
      note: '本机导入只检查格式与一致性，不能认证内容或来源真实性。',
      fileKey: expectedFileKey,
      nodeId: expectedNodeId,
      readAt: data.readAt,
      version: isText(data.versionId) ? { status: 'declared', id: data.versionId } : { status: 'unknown', id: null },
      inputSha256: digest(bytes),
    },
    importedAt: new Date().toISOString(),
    missingFields,
    node,
    originalResponse: raw,
  };
  const out = await open(resolve(outputPath), 'wx', 0o600);
  try { await out.writeFile(`${JSON.stringify(result, null, 2)}\n`, 'utf8'); } finally { await out.close(); }
  return { output: resolve(outputPath), nodeId: expectedNodeId, inputSha256: result.source.inputSha256, version: result.source.version.status, missingFields, authenticated: false };
}
