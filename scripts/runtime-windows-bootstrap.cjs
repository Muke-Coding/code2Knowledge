/** Windows分发依赖连接入口；ZIP内不含符号链接，首次启动只为本包受控目录创建无需提权的junction。 */
const fs = require('node:fs');
const path = require('node:path');
/**
 * 校验清单全部路径后创建包内目录连接；不接受外部路径、文件连接或已被替换的目录。
 * @param {string} root 已解压运行时根，调用者负责限制其写入ACL。
 * @returns {void} 依赖可解析；重复运行验证现有连接而非覆盖。
 * @throws {Error} 清单、路径、链接或目录身份不符时拒绝。
 */
function bootstrap(root) {
  const boundary = fs.realpathSync(root);
  const records = JSON.parse(fs.readFileSync(path.join(boundary, 'runtime-links.json'), 'utf8'));
  if (!Array.isArray(records) || records.length > 10000) throw new Error('依赖清单不合法');
  /** @param {string} candidate 规范绝对路径 @returns {boolean} 是否仍在本包内 */
  function inside(candidate) {
    const relative = path.relative(boundary, candidate);
    return !relative.startsWith('..') && !path.isAbsolute(relative);
  }
  const plans = records.map((record) => {
    if (
      !record ||
      Object.keys(record).sort().join() !== 'link,target' ||
      typeof record.link !== 'string' ||
      typeof record.target !== 'string' ||
      // eslint-disable-next-line no-control-regex -- 安全边界必须拒绝NUL及控制字符，不能删除此匹配。
      /[\\\x00-\x1f:]/.test(record.link + record.target) ||
      !record.link.startsWith('node_modules/') ||
      record.link.split('/').some((part) => !part || part === '.' || part === '..') ||
      path.isAbsolute(record.target)
    )
      throw new Error('依赖路径不合法');
    const link = path.resolve(boundary, record.link);
    const target = path.resolve(boundary, record.target);
    if (
      !inside(link) ||
      !inside(target) ||
      !inside(fs.realpathSync(path.dirname(link))) ||
      fs.realpathSync(path.dirname(link)) !== path.dirname(link) ||
      !fs.statSync(target).isDirectory() ||
      fs.realpathSync(target) !== target
    )
      throw new Error('依赖目录越界或被替换');
    return { link, target };
  });
  if (new Set(plans.map((plan) => plan.link.toLowerCase())).size !== plans.length)
    throw new Error('依赖连接重复');
  for (const plan of plans) {
    let existing;
    try {
      existing = fs.lstatSync(plan.link);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (existing) {
      if (!existing.isSymbolicLink() || fs.realpathSync(plan.link) !== plan.target)
        throw new Error('依赖连接冲突');
    } else fs.symlinkSync(plan.target, plan.link, 'junction');
  }
}
if (require.main === module) {
  try {
    bootstrap(__dirname);
  } catch {
    process.stderr.write('Windows依赖初始化失败；请重新安装到本人私有目录\n');
    process.exitCode = 1;
  }
}
module.exports = { bootstrap };
