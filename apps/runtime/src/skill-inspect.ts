/** 服务端固定校验及审核副本入口；只处理显式暂存资产与服务端身份，不加载设备或模型配置。 */
import { readFile, writeFile } from 'node:fs/promises';
import { ZipFile } from 'yazl';
import { readSkillBundle, readSkillBytes } from './skill-adapter.js';
import { skillReport } from './skill-report.js';
import { confirmAsset, type ReviewAudit } from './review-assets.js';
try {
  if (![3, 5].includes(process.argv.length) || !process.argv[2]) throw new Error('input');
  let bundle = await readSkillBundle(process.argv[2]);
  if (process.argv.length === 5) {
    const audit = JSON.parse(await readFile(process.argv[3]!, 'utf8')) as ReviewAudit;
    const zip = new ZipFile();
    for (const file of bundle.files)
      zip.addBuffer(Buffer.from(confirmAsset(file, audit)), file.path, {
        mtime: new Date('2000-01-01T00:00:00Z'),
      });
    const chunks: Buffer[] = [];
    const finished = new Promise<Buffer>((resolve, reject) => {
      zip.outputStream.on('data', (chunk: Buffer) => chunks.push(chunk));
      zip.outputStream.on('error', reject);
      zip.on('error', reject);
      zip.outputStream.on('end', () => resolve(Buffer.concat(chunks)));
    });
    zip.end();
    const archive = await finished;
    // 写入前用生产内核重新验证全部审核记录与内容指纹，失败不生成可发布副本。
    bundle = await readSkillBytes(archive);
    await writeFile(process.argv[4]!, archive, { mode: 0o600, flag: 'wx' });
  }
  process.stdout.write(JSON.stringify(await skillReport(bundle.files, bundle.digest)));
} catch {
  process.stderr.write('知识包校验或审核副本生成失败');
  process.exitCode = 1;
}
