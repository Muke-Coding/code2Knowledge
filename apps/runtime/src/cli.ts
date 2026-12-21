#!/usr/bin/env node
/** 运行时CLI入口；支持私有配对、前台或后台服务、自动使用设备Git权限拉取代码来源、资料根许可及多来源逆向；正式分发包的后台服务支持自动升级。 */
import { manageService, type ServiceAction } from './service.js';
import { startBackground } from './background.js';
import { bindDocuments, unbindDocuments } from './document-bindings.js';
import { configureAgent, enableExistingAgent, disableAgent } from './agent-profile.js';
import { importCandidate } from './candidate-import.js';
import { bindRemote, unbindRemote } from './remote-sources.js';
import { bindSource, unbindSource } from './source-bindings.js';
import { diagnose } from './doctor.js';
import { diagnoseGit } from './git-diagnostics.js';
import { pair, serverOrigin, ConnectionFailure } from './connection.js';
import { runtimeHome, requireUnpaired, saveDevice, AlreadyPairedError } from './store.js';
import { start, status, stop } from './daemon.js';
import { diagnoseAgents } from './agent-diagnostics.js';
import { hostname } from 'node:os';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';

/** 仅包含可公开的输入提示，不携带用户输入。 */
class PairingInputError extends Error {}
/**
 * 从标准输入读取配对码，TTY不回显；禁止把码放命令参数/环境变量，避免历史记录和进程列表泄露。
 * @returns 去首尾空格的单次码，不为空。
 * @throws {Error} 输入为空、超过256字节或取消时拒绝。
 */
async function pairingCode(): Promise<string> {
  if (process.stdin.isTTY) {
    const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
    const reader = createInterface({ input: process.stdin, output: silent, terminal: true });
    // 必须先切换终端为不回显输入再展示提示；自动粘贴可能在提示出现后立即发送，反序会泄露配对码。
    console.log('粘贴平台生成的配对码，然后回车（不回显）：');
    try {
      return await new Promise((done, reject) => {
        reader.once('line', (line) =>
          line.length <= 256
            ? done(line.trim())
            : reject(new PairingInputError('输入过长，请仅复制 43 位配对码')),
        );
        reader.once('SIGINT', () => reject(new PairingInputError('已取消配对')));
      });
    } finally {
      reader.close();
      silent.end();
    }
  }
  let result = '';
  for await (const chunk of process.stdin) {
    result += String(chunk);
    if (result.length > 256) throw new PairingInputError('输入过长，请仅复制 43 位配对码');
  }
  return result.trim();
}
/**
 * 解析已确认命令；凭证只在私有文件内保存，不输出任何未知异常内容。
 * @param args 去除Node路径后的参数，不为空，空数组显示帮助。
 * @returns 本次操作完成；失败用退出码1或2表达，无业务返回。
 */
export async function main(args: string[]): Promise<void> {
  if (!args.length || (args.length === 1 && args[0] === '--help')) {
    console.log(
      '用法：\n  c2k-runtime doctor [--server ORIGIN]\n  c2k-runtime doctor-git --url REPOSITORY --branch BRANCH\n  c2k-runtime connect --server ORIGIN --name NAME\n  c2k-runtime start [--once | --background]\n  c2k-runtime service install|start|stop|status|uninstall\n  c2k-runtime status\n  c2k-runtime stop\n  代码：任务自动按平台来源地址和分支拉取，使用设备本机 Git 凭证，无需手动绑定\n资料：c2k-runtime bind-documents --id SOURCE_UUID --revision NUMBER --root LOCAL_PATH\n  c2k-runtime unbind-documents --id SOURCE_UUID\n模型：c2k-runtime discover-agents\n  c2k-runtime enable-agent --id claude|codex --use-existing\n  c2k-runtime disable-agent\n  c2k-runtime configure-agent --file PRIVATE_JSON\n导入：c2k-runtime import-candidate --archive ZIP --bindings JSON [--request UUID]\n配对码仅从标准输入读取。接入后执行service install安装并启动系统服务；macOS登录后自动恢复，Linux要求systemd用户服务及linger。service stop停止到下次登录/启动，service uninstall移除自启动并保留配对和资料许可。服务状态用service status，平台在线以心跳为准。start/--once/--background保留为维护兼容入口，不安装自启动。代码来源在任务隔离目录自动拉取并在完成后删除；资料目录通过 Web 工单触发设备原生选择器；任务按选定CLI默认使用本机已有登录或模型设置；disable-agent暂停执行。',
    );
    return;
  }
  try {
    if (
      args[0] === 'doctor' &&
      (args.length === 1 || (args.length === 3 && args[1] === '--server'))
    ) {
      const result = await diagnose(args[2]);
      console.log(JSON.stringify(result));
      if (!result.nodeSupported || result.platform === 'unavailable') process.exitCode = 1;
      return;
    }
    if (
      args[0] === 'doctor-git' &&
      args.length === 5 &&
      args[1] === '--url' &&
      args[3] === '--branch'
    ) {
      try {
        const result = await diagnoseGit(args[2]!, args[4]!, (message) => console.error(message));
        console.log(JSON.stringify(result, null, 2));
        if (!result.ok) process.exitCode = 1;
      } catch {
        console.error(
          'Git 自检未完成：请检查仓库地址、分支、Git 配置和本机临时目录权限；无需重新配对。',
        );
        process.exitCode = 1;
      }
      return;
    }
    if (args[0] === 'doctor-git') {
      console.error('用法：c2k-runtime doctor-git --url REPOSITORY --branch BRANCH');
      process.exitCode = 2;
      return;
    }
    const home = runtimeHome();
    if (
      args[0] === 'service' &&
      args.length === 2 &&
      ['install', 'start', 'stop', 'status', 'uninstall'].includes(args[1]!)
    ) {
      const result = await manageService(home, args[1] as ServiceAction);
      if (args[1] === 'install')
        console.log(
          '系统服务已安装并请求启动；macOS重启后登录自动恢复，Linux由systemd及linger恢复。平台在线状态请查看设备列表；不要移动当前运行时或Node安装目录。',
        );
      console.log(JSON.stringify(result));
      return;
    }
    if (
      args[0] === 'bind-remote' &&
      (args.length === 7 || args.length === 9) &&
      args[1] === '--id' &&
      args[3] === '--revision' &&
      args[5] === '--url' &&
      (args.length === 7 || args[7] === '--credentials')
    ) {
      bindRemote(home, args[2]!, Number(args[4]), args[6]!, args[8] ?? '');
      console.log('设备专用远程许可已保存；正式任务在设备隔离目录拉取，不复用全局Git凭证');
      return;
    }
    if (args[0] === 'unbind-remote' && args.length === 3 && args[1] === '--id') {
      unbindRemote(home, args[2]!);
      console.log('远程来源许可已撤销');
      return;
    }
    if (
      args[0] === 'bind-documents' &&
      args.length === 7 &&
      args[1] === '--id' &&
      args[3] === '--revision' &&
      args[5] === '--root' &&
      args[2] &&
      args[4] &&
      args[6]
    ) {
      bindDocuments(home, args[2], Number(args[4]), args[6]);
      console.log('本机资料根许可已保存；仅对确认的配置版本生效');
      return;
    }
    if (args[0] === 'unbind-documents' && args.length === 3 && args[1] === '--id' && args[2]) {
      unbindDocuments(home, args[2]);
      console.log('本机资料许可已撤销；未删除原始资料');
      return;
    }
    if (args[0] === 'discover-agents' && args.length === 1) {
      console.log(JSON.stringify(await diagnoseAgents(home, new AbortController().signal)));
      return;
    }
    if (
      args[0] === 'enable-agent' &&
      args.length === 4 &&
      args[1] === '--id' &&
      ['claude', 'codex'].includes(args[2] ?? '') &&
      args[3] === '--use-existing'
    ) {
      await enableExistingAgent(home, args[2]);
      console.log(
        '已显式允许本设备任务使用所选CLI的已有身份及受支持模型连接字段，材料可能发送到该账号的模型服务。未调用模型验证登录，禁用hooks、宿主工具和MCP；使用disable-agent撤销。仅环境变量或动态凭证脚本的配置请改用configure-agent。',
      );
      return;
    }
    if (args[0] === 'disable-agent' && args.length === 1) {
      disableAgent(home);
      console.log('已撤销本设备模型执行许可；不会退出或删除原账号。');
      return;
    }
    if (args[0] === 'configure-agent' && args.length === 3 && args[1] === '--file' && args[2]) {
      configureAgent(home, args[2]);
      console.log(
        '已保存本机模型执行配置；未调用模型，未上传平台。已有身份模式仅沿用明确许可的账号与模型连接',
      );
      return;
    }
    if (
      args[0] === 'connect' &&
      (args.length === 3 || (args.length === 5 && args[3] === '--name' && args[4])) &&
      args[1] === '--server' &&
      args[2]
    ) {
      let stage = '平台地址不合法，请检查 HTTPS 地址';
      try {
        const server = serverOrigin(args[2]);
        stage = '设备目录检查失败，请检查当前用户的目录所有权和访问权限';
        requireUnpaired(home);
        const name = (args[4] ?? hostname()).trim();
        if (!name || name.length > 80)
          throw new PairingInputError('请用 --name 指定 1 至 80 字符的设备名称');
        stage = '未能读取配对码，请重新输入';
        const code = await pairingCode();
        if (!code) throw new PairingInputError('未收到配对码，请复制后重新输入');
        if (!/^[A-Za-z0-9_-]{43}$/.test(code))
          throw new PairingInputError(
            `配对码格式错误，收到 ${code.length} 个字符，请复制完整的 43 位配对码`,
          );
        stage = '平台响应格式异常，请检查平台与运行时版本';
        const credential = await pair(server, code, name);
        stage =
          '平台已接受配对，但本机保存失败。请检查设备目录权限和磁盘空间，核对平台设备记录后重新生成配对码';
        saveDevice(home, { server, ...credential });
        console.log('设备已配对，凭证已保存。执行 service install 安装并启动系统服务');
      } catch (error) {
        if (error instanceof AlreadyPairedError) throw error;
        if (error instanceof PairingInputError) stage = error.message;
        if (error instanceof ConnectionFailure) {
          if (error.status === 401)
            stage =
              '平台拒绝配对（401），请检查设备接入权限并使用新生成的配对码，5 分钟内仅可使用一次';
          else if (error.status === 409) stage = '平台不支持当前协议（409），请下载新版运行时';
          else if (error.status) stage = `平台配对请求失败（HTTP ${error.status}）`;
          else stage = '未获得有效配对响应，请检查网络、证书与平台接口';
        }
        console.error(stage);
        process.exitCode = 1;
      }
      return;
    }
    if (
      args[0] === 'import-candidate' &&
      (args.length === 5 || args.length === 7) &&
      args[1] === '--archive' &&
      args[3] === '--bindings' &&
      args[2] &&
      args[4] &&
      (args.length === 5 || args[5] === '--request')
    ) {
      await importCandidate(home, args[2], args[4], args[6]);
      return;
    }
    if (
      args[0] === 'bind-source' &&
      args.length === 7 &&
      args[1] === '--id' &&
      args[3] === '--revision' &&
      args[5] === '--repo' &&
      args[2] &&
      args[4] &&
      args[6]
    ) {
      bindSource(home, args[2], Number(args[4]), args[6]);
      console.log('本机来源许可已保存；仅对确认的配置版本生效');
      return;
    }
    if (args[0] === 'unbind-source' && args.length === 3 && args[1] === '--id' && args[2]) {
      unbindSource(home, args[2]);
      console.log('本机来源许可已撤销；未删除仓库');
      return;
    }
    if (args[0] === 'start' && args.length === 2 && args[1] === '--background') {
      await startBackground(home);
      console.log(
        '后台运行时已启动并确认平台连接；可关闭终端。使用status查看本机状态，stop停止；不会开机自启。',
      );
      return;
    }
    if (args[0] === 'start' && (args.length === 1 || (args.length === 2 && args[1] === '--once'))) {
      await start(home, args[1] === '--once');
      return;
    }
    if (args[0] === 'status' && args.length === 1) {
      console.log(JSON.stringify(status(home)));
      return;
    }
    if (args[0] === 'stop' && args.length === 1) {
      console.log(stop(home) ? '已请求停止本机心跳进程' : '本机没有活动心跳进程');
      return;
    }
    console.error('命令或参数不受支持，使用--help查看用法');
    process.exitCode = 2;
  } catch (error) {
    console.error(
      error instanceof AlreadyPairedError
        ? error.message
        : args[0] === 'service'
          ? error instanceof Error &&
            /^(当前用户|Linux开机|用户systemd|launchd|systemd|服务|安装路径|系统服务|当前目录)/.test(
              error.message,
            )
            ? error.message
            : '系统服务操作失败；请检查配对、用户权限、OS服务管理器和Node安装路径，使用service status核对。'
          : error instanceof ConnectionFailure
            ? error.message
            : args[0] === 'enable-agent'
              ? error instanceof Error &&
                error.message === '现有CLI依赖临时配置覆盖，请改用configure-agent'
                ? error.message
                : '未启用已有身份；请检查CLI安装与目录权限；请运行 discover-agents 检查配置与 ACP 会话。'
              : args[0] === 'configure-agent'
                ? '模型配置未保存；请检查专用配置字段、绝对路径、内网TLS端点及文件0600权限。'
                : args[0] === 'import-candidate'
                  ? '候选导入未完成；请检查包格式、本机来源许可及当前分析授权；若已输出请求ID，重试时沿用该ID。'
                  : args[0] === 'start'
                    ? '运行时未启动；请检查是否已配对、凭证有效期、平台连接和同目录活动实例。使用status检查状态，start --once检查连接。'
                    : args[0] === 'bind-source' || args[0] === 'bind-documents'
                      ? '来源许可未保存；请检查来源UUID、配置版本、配对身份以及本机普通Git仓库目录与权限。'
                      : '操作未完成；请检查配对码、平台地址及设备目录权限。已配对目录不可覆盖；需要重新配对时选择新目录并撤销旧设备。',
    );
    process.exitCode = 1;
  }
}
await main(process.argv.slice(2));
