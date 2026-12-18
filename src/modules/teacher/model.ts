import { one, rows } from "../../config/db.js";

export const findTeacherTest = (testId: number, teacherId: string, isAdmin: boolean) =>
  one(
    "select * from tests where id=$1 and ($2 or teacher_id=$3)",
    testId,
    isAdmin,
    teacherId,
  );

export const findTestForUpdate = (testId: number) =>
  one("select * from tests where id=$1 for update", testId);

export const findActiveInProgress = (testId: number) =>
  one("select id from in_progress_attempts where test_id=$1", testId);

export const listQuestions = (tid: number) =>
  rows(
    "select q.*, p.storage_url as pdf_url from questions q left join pdf_documents p on p.id=q.pdf_id where q.test_id=$1 order by q.order_index",
    tid,
  );

export const listInstitutionStudents = (institutionId: number) =>
  rows(
    "select * from users where institution=$1 and role='student'",
    institutionId,
  );

export const updateDraftTest = (args: unknown[], testId: number) =>
  one(
    "update tests set title=$1,institution=$2,subject=$3,topic=$4,standard=$5,division=$6,medium=$7,student_group=$8,duration_minutes=$9,status=$10,shuffle_questions=$11,scheduled_at=$12,assigned_student_ids=$13,level=$15,target_divisions=$16 where teacher_id=$14 and id=$17 and status='draft' returning *",
    ...args,
    testId,
  );

export const insertTest = (args: unknown[], testCode: string) =>
  one(
    "insert into tests(title,institution,subject,topic,standard,division,medium,student_group,duration_minutes,status,shuffle_questions,scheduled_at,assigned_student_ids,teacher_id,level,target_divisions,test_code) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) returning *",
    ...args,
    testCode,
  );

export const deleteTestQuestions = (testId: number) =>
  one("delete from questions where test_id=$1", testId);

export const insertQuestion = (args: unknown[]) =>
  one(
    "insert into questions(test_id,order_index,question_text,option_a,option_b,option_c,option_d,correct_answer,explanation,image_url,pdf_source,pdf_id,question_number,page_number,bbox) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)",
    ...args,
  );

export const insertTestBackup = (testId: number, snapshot: string) =>
  one("insert into test_backups(test_id,snapshot) values($1,$2)", testId, snapshot);

export const insertAttemptBackups = (testId: number) =>
  one(
    "insert into attempt_backups(test_id,snapshot) select test_id,to_jsonb(a) from attempts a where test_id=$1",
    testId,
  );

export const setTestStatusArchived = (testId: number) =>
  one("update tests set status='archived' where id=$1", testId);

export const deleteTest = (testId: number) =>
  one("delete from tests where id=$1", testId);

export const restoreTestStatus = (testId: number) =>
  one(
    "update tests set status=(select snapshot->>'status' from test_backups where test_id=$1 order by id desc limit 1) where id=$1",
    testId,
  );

export const findPdfDocument = (pdfId: string) =>
  one(
    "select id,teacher_id,filename,page_count,question_pages,file_data from pdf_documents where id=$1",
    pdfId,
  );

export const findStudentPdfAccess = (pdfId: string, studentId: string) =>
  one(
    "select q.id from questions q where q.pdf_id=$1 and (exists(select 1 from in_progress_attempts where test_id=q.test_id and student_id=$2) or exists(select 1 from attempts where test_id=q.test_id and student_id=$2)) limit 1",
    pdfId,
    studentId,
  );

export const findMcqEditor = (mcqId: number) =>
  one(
    `select q.*, t.teacher_id, p.storage_url as pdf_url, p.page_count, p.filename as pdf_filename
     from questions q
     join tests t on t.id=q.test_id
     left join pdf_documents p on p.id=q.pdf_id
     where q.id=$1`,
    mcqId,
  );

export const findMcqOwner = (mcqId: number) =>
  one(
    "select q.id, t.teacher_id from questions q join tests t on t.id=q.test_id where q.id=$1",
    mcqId,
  );

export const updateMcq = (args: unknown[], mcqId: number) =>
  one(
    `update questions set
      question_text = coalesce($1, question_text),
      option_a = coalesce($2, option_a),
      option_b = coalesce($3, option_b),
      option_c = coalesce($4, option_c),
      option_d = coalesce($5, option_d),
      correct_answer = case when $6::boolean then $7 else correct_answer end,
      explanation = coalesce($8, explanation),
      question_number = coalesce($9, question_number),
      page_number = coalesce($10, page_number),
      bbox = coalesce($11, bbox)
     where id=$12 returning *`,
    ...args,
    mcqId,
  );

export const updateMaterial = (args: unknown[], materialId: number) =>
  one(
    "update study_materials set institution=$1,standard=$2,division=$3,medium=$4,subject=$5,student_group=$6,assigned_student_ids=$7,title=$8,description=$9,material_type=$10,url=$11,academic_year=$12,teacher_name=$13,updated_at=now() where teacher_id=$14 and id=$15 returning id",
    ...args,
    materialId,
  );

export const insertMaterial = (args: unknown[]) =>
  one(
    "insert into study_materials(institution,standard,division,medium,subject,student_group,assigned_student_ids,title,description,material_type,url,academic_year,teacher_name,teacher_id) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning id",
    ...args,
  );

export const deleteMaterial = (materialId: number, userId: string, isAdmin: boolean) =>
  one(
    "delete from study_materials where id=$1 and (teacher_id=$2 or $3)",
    materialId,
    userId,
    isAdmin,
  );
