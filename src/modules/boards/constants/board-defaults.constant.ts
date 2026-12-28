import { StatusColor } from '@common/types';

/**
 * Cột tạo sẵn cho mọi board mới. `isDefault` khiến API từ chối xoá cột
 * (CANNOT_DELETE_DEFAULT_COLUMN).
 */
export const DEFAULT_COLUMNS = [
  {
    title: 'To Do',
    statusColor: StatusColor.BLUE,
    position: 0,
    isDefault: true,
  },
  {
    title: 'In Progress',
    statusColor: StatusColor.GREEN,
    position: 1,
    isDefault: true,
  },
  {
    title: 'Resolved',
    statusColor: StatusColor.TEAL,
    position: 2,
    isDefault: true,
  },
  {
    title: 'Closed',
    statusColor: StatusColor.BLACK,
    position: 3,
    isDefault: true,
  },
] as const;
