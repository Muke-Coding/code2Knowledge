/** 整包审核契约验收；直接使用已发布内核检查指纹，防止审核状态与代码核验、证据和Markdown正文混淆。 */
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { contentHash, parseAsset } from '@code2knowledge/kernel';
/** 合成资产解析结果；测试只断言明确构造的字段，不用于生产输入解析。 */
interface ParsedFixture {
  /** 文件元数据。 */
  meta: {
    /** 文件审核状态。 */
    review_status: string;
    /** 代码核验状态，缺省代表未声明。 */
    status?: string;
    /** 文件内容指纹。 */
    review: {
      /** 共享内核的SHA256。 */
      content_sha256: string;
    };
  };
  /** 完整结构和条目。 */
  value: {
    /** 合成业务结论列表。 */
    claims: Array<{
      /** 代码核验状态，与业务审核独立。 */
      status: string;
      /** 本次业务审核状态。 */
      review_status: string;
      /** 条目审核内容指纹。 */
      review: {
        /** 排除审核字段后的条目摘要。 */
        content_sha256: string;
      };
      /** 不修改的原始证据载荷。 */
      evidence: unknown[];
    }>;
  };
  /** Markdown正文，YAML没有。 */
  body?: string;
}
import { confirmAsset } from './review-assets.js';
/** 合成人工确认，不含客户身份或数据。 */
const audit = {
  reviewer: 'test-reviewer',
  reviewed_at: '2026-12-01T00:00:00Z',
  basis: '人工确认整包业务内容',
};
/** YAML业务对象用于检查数字、中文键、已有审核和证据不改变指纹契约。 */
const yaml =
  'meta:\n  review_status: pending\nclaims:\n  - id: CLAIM:a\n    review_status: rejected\n    status: UNVERIFIED\n    amount: 1.0\n    tiny: 1e-7\n    large: 1e21\n    evidence:\n      - review_status: pending\n        snippet: review_status pending\n';
await test('整包审核附带真实依据和内核指纹，代码与证据不升级', () => {
  const content = confirmAsset({ path: 'domains/claims.yaml', content: yaml, sha256: '' }, audit);
  const parsed = parseAsset('domains/claims.yaml', content) as unknown as ParsedFixture;
  assert.equal(parsed.meta.review_status, 'confirmed');
  assert.deepEqual(parsed.meta.review, { ...audit, content_sha256: contentHash(parsed.value) });
  const claim = parsed.value.claims[0]!;
  assert.equal(claim.status, 'UNVERIFIED');
  assert.equal(claim.review_status, 'confirmed');
  assert.equal(claim.review.content_sha256, contentHash(claim));
  assert.deepEqual(claim.evidence[0], {
    review_status: 'pending',
    snippet: 'review_status pending',
  });
});
await test('Markdown正文原样保留，审核指纹包含正文且不沿用旧指纹', () => {
  const body = '\r\n# 流程\r\n```yaml\r\nreview_status: pending\r\n```\r\n';
  const input = '---\r\nreview_status: pending\r\nstatus: VERIFIED\r\n---\r\n' + body;
  const content = confirmAsset({ path: 'domains/overview.md', content: input, sha256: '' }, audit);
  const before = parseAsset('domains/overview.md', input) as unknown as ParsedFixture;
  const after = parseAsset('domains/overview.md', content) as unknown as ParsedFixture;
  assert.equal(after.body, before.body);
  assert.equal(after.meta.status, 'VERIFIED');
  assert.equal(after.meta.review.content_sha256, contentHash(after.value));
  assert.notEqual(
    after.meta.review.content_sha256,
    contentHash({ ...after.value, body: '修改后' }),
  );
});
await test('拒绝重复键、未闭合frontmatter和缺失人工确认依据', () => {
  assert.throws(() =>
    confirmAsset(
      {
        path: 'domains/claims.yaml',
        content: 'review_status: pending\nreview_status: rejected\n',
        sha256: '',
      },
      audit,
    ),
  );
  assert.throws(() =>
    confirmAsset(
      { path: 'domains/a.md', content: '---\nreview_status: pending\n', sha256: '' },
      audit,
    ),
  );
  assert.throws(() =>
    confirmAsset({ path: 'domains/a.yaml', content: yaml, sha256: '' }, { ...audit, reviewer: '' }),
  );
});
