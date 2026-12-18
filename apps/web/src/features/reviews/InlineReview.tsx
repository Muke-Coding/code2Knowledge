/** 工单内的只读审核摘要；决定操作统一由待我审核页面承载。 */
import { useEffect, useState } from 'react';
import { Alert, Descriptions, Spin, Tag } from 'antd';
import type { Review } from '@c2k/contracts';
import { failureMessage, getReview } from '../../api';
/** 已可读取候选的工单审核上下文。 */
interface Props {
  /** 当前绑定审核UUID。 */
  reviewId: string;
}
/** @param props 当前固定审核标识 @returns 只读状态、审核人与意见，不提供审核决定入口 */
export default function InlineReview(props: Props) {
  const [review, setReview] = useState<Review | null>(null),
    [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setReview(null);
    setError('');
    getReview(props.reviewId)
      .then((row) => {
        if (active) setReview(row);
      })
      .catch((reason) => {
        if (active) setError(failureMessage(reason));
      });
    return () => {
      active = false;
    };
  }, [props.reviewId]);
  return (
    <section className="inline-review">
      {error && <Alert role="alert" type="error" message={error} />}
      {!review ? (
        !error && <Spin />
      ) : (
        <>
          <Descriptions
            column={{ xs: 1, sm: 3 }}
            items={[
              {
                key: 'state',
                label: '状态',
                children: (
                  <Tag
                    color={
                      review.state === 'CONFIRMED'
                        ? 'success'
                        : review.state === 'REJECTED'
                          ? 'error'
                          : 'warning'
                    }
                  >
                    {review.state === 'CONFIRMED'
                      ? '审核确认'
                      : review.state === 'REJECTED'
                        ? '已驳回'
                        : '待审核'}
                  </Tag>
                ),
              },
              { key: 'reviewer', label: '审核人', children: review.reviewerName },
              { key: 'comment', label: '审核意见', children: review.comment || '尚未填写' },
            ]}
          />
        </>
      )}
    </section>
  );
}
