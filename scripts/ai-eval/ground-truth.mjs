// Đáp án đúng tính thẳng từ DB lúc chạy, cùng định nghĩa với tool của trợ lý
// (cột "xong" theo tên cột, quá hạn = dueDate < hôm nay và chưa xong).

const DONE_LIKE =
  /\b(done|closed?|complete[d]?|finish(ed)?|resolved|released|shipped)\b|hoàn thành|hoàn tất|(?<!(?:chưa|sắp|gần)\s)\bxong\b|đóng/iu;

const iso = (date) => (date ? date.toISOString().slice(0, 10) : null);
const addDays = (isoDate, days) => {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return iso(date);
};

export async function loadGroundTruth(prisma, boardId, today) {
  const [columns, memberRows, cardRows, versions] = await Promise.all([
    prisma.column.findMany({
      where: { boardId, deletedAt: null },
      orderBy: { position: 'asc' },
      select: { id: true, title: true },
    }),
    prisma.boardMember.findMany({
      where: { boardId, deletedAt: null },
      select: {
        userId: true,
        role: true,
        user: { select: { displayName: true } },
      },
    }),
    prisma.card.findMany({
      where: { boardId, deletedAt: null },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        cardCode: true,
        title: true,
        columnId: true,
        priority: true,
        assigneeUserId: true,
        dueDate: true,
        estimatedHours: true,
        createdAt: true,
        versionId: true,
        _count: { select: { attachments: { where: { deletedAt: null } } } },
      },
    }),
    prisma.version.findMany({
      where: { boardId, deletedAt: null },
      select: { id: true, name: true },
    }),
  ]);

  const doneIds = new Set(
    columns.filter((c) => DONE_LIKE.test(c.title)).map((c) => c.id),
  );
  const columnTitle = new Map(columns.map((c) => [c.id, c.title]));
  const members = memberRows.map((m) => ({
    userId: m.userId,
    name: m.user.displayName,
    role: m.role,
  }));
  const memberName = new Map(members.map((m) => [m.userId, m.name]));

  const cards = cardRows.map((c) => ({
    id: c.id,
    code: c.cardCode,
    title: c.title,
    columnId: c.columnId,
    column: columnTitle.get(c.columnId),
    done: doneIds.has(c.columnId),
    priority: c.priority,
    assigneeUserId: c.assigneeUserId,
    assignee: c.assigneeUserId ? memberName.get(c.assigneeUserId) : null,
    dueDate: iso(c.dueDate),
    estimatedHours: c.estimatedHours,
    createdAt: iso(c.createdAt),
    versionId: c.versionId,
    attachments: c._count.attachments,
  }));
  const open = cards.filter((c) => !c.done);
  const overdue = open.filter((c) => c.dueDate && c.dueDate < today);

  return {
    today,
    boardId,
    columns: columns.map((c) => ({
      ...c,
      done: doneIds.has(c.id),
      count: cards.filter((card) => card.columnId === c.id).length,
    })),
    members,
    versions,
    cards,
    open,
    overdue,
    unassigned: cards.filter((c) => !c.assigneeUserId),
    unassignedOpen: open.filter((c) => !c.assigneeUserId),
    highPriority: cards.filter((c) => c.priority === 3),
    highPriorityOpen: open.filter((c) => c.priority === 3),
    dueNext7: open.filter(
      (c) => c.dueDate && c.dueDate >= today && c.dueDate <= addDays(today, 7),
    ),
    createdLast14: cards.filter((c) => c.createdAt >= addDays(today, -14)),
    addDays: (days) => addDays(today, days),
  };
}
