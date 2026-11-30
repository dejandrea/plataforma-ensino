// Check before creating external calendar events; the database trigger enforces
// the same rule for direct writes and concurrent requests.
export const assertStudentCanBook = async (client: any, studentId: string, asManagement = false) => {
  const check = asManagement ? "assert_admin_can_book_student" : "assert_student_can_book";
  const { error } = await client.rpc(check, { p_student_id: studentId });
  if (error) throw new Error(error.message || "Não foi possível verificar a liberação de novas aulas.");
};
