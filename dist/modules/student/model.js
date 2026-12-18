import { one, rows } from "../../config/db.js";
import { publicFields } from "../../middleware/auth.js";
const catalog = "select t.*,u.name teacher_name,(select count(*)::int from questions where test_id=t.id) question_count from tests t join users u on t.teacher_id=u.id ";
export const listPublishedTestsForInstitution = (institutionId) => rows(catalog +
    "where t.institution=$1 and t.status='published' and exists(select 1 from institutions where id=$1 and is_active) order by t.id desc", institutionId);
export const listTeacherTests = (teacherId) => rows(catalog + "where teacher_id=$1 order by t.id desc", teacherId);
export const listAllTests = () => rows(catalog + "order by t.id desc");
export const listStudentProgress = (studentId) => rows("select test_id,deadline from in_progress_attempts where student_id=$1", studentId);
export const findActiveInstitution = (institutionId) => one("select id from institutions where id=$1 and is_active", institutionId);
export const findTestByCodeForUpdate = (code) => one("select * from tests where test_code=$1 for update", code);
export const findAttemptByTestAndStudent = (testId, studentId) => one("select id from attempts where test_id=$1 and student_id=$2", testId, studentId);
export const upsertInProgressAttempt = (testId, studentId, durationSeconds) => one("insert into in_progress_attempts(test_id,student_id,remaining_seconds,deadline) values($1,$2,$3,now()+$3::int*interval '1 second') on conflict(test_id,student_id) do update set updated_at=now() returning *", testId, studentId, durationSeconds);
export const listExamQuestions = (testId) => rows("select id,question_text,option_a,option_b,option_c,option_d,image_url,pdf_id,page_number,bbox,coalesce(case when pdf_source->>'original'='true' then pdf_source->>'labels' end, bbox->>'labels') as pdf_labels from questions where test_id=$1 order by order_index", testId);
export const findInProgressForUpdate = (testId, studentId) => one("select * from in_progress_attempts where test_id=$1 and student_id=$2 for update", testId, studentId);
export const updateInProgressAttempt = (index, selectedAnswers, remaining, revision, attemptId) => one("update in_progress_attempts set current_question_index=$1,selected_answers=$2,remaining_seconds=$3,revision=$4,updated_at=now() where id=$5", index, selectedAnswers, remaining, revision, attemptId);
export const listTestQuestions = (testId) => rows("select * from questions where test_id=$1 order by order_index", testId);
export const insertAttempt = (testId, studentId, score, total, selectedAnswers) => one("insert into attempts(test_id,student_id,score,total_questions,selected_answers) values($1,$2,$3,$4,$5) returning id", testId, studentId, score, total, selectedAnswers);
export const deleteInProgressAttempt = (attemptId) => one("delete from in_progress_attempts where id=$1", attemptId);
export const listAttempts = (role, userId) => {
    const sql = "select a.id,a.score,a.total_questions,a.submitted_at,a.student_id,a.test_id,t.title,t.subject,s.name from attempts a join users s on s.id=a.student_id join tests t on t.id=a.test_id ";
    return rows(sql +
        (role === "student"
            ? "where a.student_id=$1 "
            : role === "teacher"
                ? "where t.teacher_id=$1 "
                : "") +
        "order by a.id desc", ...(role === "admin" ? [] : [userId]));
};
export const findAttemptDetail = (attemptId) => one("select a.*,t.title,t.subject,t.teacher_id,s.name from attempts a join tests t on t.id=a.test_id join users s on s.id=a.student_id where a.id=$1", attemptId);
export const listExpiredInProgress = () => rows("select * from in_progress_attempts where deadline<=now()");
export const listNewlyLiveScheduledTests = (from, to) => rows("select * from tests where status='published' and scheduled_at>$1 and scheduled_at<=$2", from, to);
export const listMaterials = () => rows("select * from study_materials order by updated_at desc");
export const findMaterialsByUrl = (url) => rows("select * from study_materials where url=$1", url);
export const findStudentQuestionAccess = (url, studentId) => one("select t.id from questions q join tests t on t.id=q.test_id where q.image_url=$1 and (exists(select 1 from attempts where test_id=t.id and student_id=$2) or exists(select 1 from in_progress_attempts where test_id=t.id and student_id=$2))", url, studentId);
export const listAllTeacherAssignments = () => rows("select * from teacher_assignments");
export const listPendingSignupRequests = () => rows("select id,name,email,institution,student_class,division,medium,student_group,academic_year,roll_no from student_signup_requests where status='pending'");
export const listNonAdminUsers = () => rows("select " + publicFields + " from users where role!='admin' order by name");
export const findPendingRequestForUpdate = (requestId) => one("select * from student_signup_requests where id=$1 and status='pending' for update", requestId);
export const approveStudentUser = (args, passwordHash) => one("insert into users(email,name,institution,student_class,medium,student_group,division,roll_no,academic_year,password_hash,role) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'student')", ...args, passwordHash);
export const updateSignupRequestStatus = (status, reviewerId, requestId) => one("update student_signup_requests set status=$1, reviewed_by=$2,password_hash=null where id=$3", status, reviewerId, requestId);
export const findConversation = (teacherId, studentId) => one("select id from chat_conversations where teacher_id=$1 and student_id=$2", teacherId, studentId);
export const markConversationRead = (conversationId, peerId) => Promise.all([
    one("update chat_conversations set unread_count=0 where id=$1", conversationId),
    one("update chat_messages set is_read=true where conversation_id=$1 and sender_id=$2", conversationId, peerId),
]);
export const listMessages = (conversationId) => rows("select m.*,t.title,t.test_code from chat_messages m left join tests t on t.id=m.attached_test_id where conversation_id=$1 order by m.id", conversationId);
export const findPublishedTeacherTest = (testId, teacherId) => one("select * from tests where id=$1 and teacher_id=$2 and status='published'", testId, teacherId);
export const upsertConversation = (teacherId, studentId) => one("insert into chat_conversations(teacher_id,student_id,unread_count) values($1,$2,1) on conflict(teacher_id,student_id) do update set last_message_at=now(),unread_count=chat_conversations.unread_count+1 returning id", teacherId, studentId);
export const insertChatMessage = (conversationId, senderId, messageText, attachedTestId) => one("insert into chat_messages(conversation_id,sender_id,message_text,attached_test_id) values($1,$2,$3,$4)", conversationId, senderId, messageText, attachedTestId);
