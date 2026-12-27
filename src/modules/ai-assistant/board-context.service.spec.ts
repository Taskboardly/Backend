import { isDoneLikeColumnTitle } from './board-context.service';

describe('isDoneLikeColumnTitle', () => {
  it.each([
    'Xong',
    'xong',
    'Đã xong',
    'Hoàn thành',
    'Hoàn tất',
    'Done',
    'Closed',
    'Completed',
    'Released',
    'Đóng',
  ])('nhận "%s" là cột đã xong', (title) => {
    expect(isDoneLikeColumnTitle(title)).toBe(true);
  });

  it.each([
    'Cần làm',
    'Đang làm',
    'Chờ thầy duyệt',
    'Chưa xong',
    'chưa xong',
    'Sắp xong',
    'Gần xong',
    'To Do',
    'In Progress',
    'Review',
    'Undone',
  ])('không nhận "%s" là cột đã xong', (title) => {
    expect(isDoneLikeColumnTitle(title)).toBe(false);
  });
});
