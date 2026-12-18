create table if not exists institutions(
 id serial primary key,name text unique not null,is_active boolean default true not null,created_at timestamptz default now());
create table if not exists academic_configurations(
 id serial primary key,institution_id int unique not null references institutions,
 standards text[] not null,divisions text[] not null,mediums text[] not null,stream_groups text[] not null,subjects text[] not null,updated_at timestamptz default now());
create table if not exists users(
 id uuid primary key default gen_random_uuid(),email text unique not null,password_hash text not null,role text not null check(role in ('student','teacher','admin')),name text not null,institution int references institutions,student_class text,division text,medium text,student_group text,roll_no text,academic_year text,active_session_token uuid,must_change_password boolean not null default false,is_active boolean not null default true,created_at timestamptz default now(),
 check(role!='student' or (institution is not null and student_class is not null and division is not null and medium is not null and roll_no is not null)));
create unique index if not exists roll on users(institution,student_class,division,medium,roll_no) where role='student';
create table if not exists student_signup_requests(
 id serial primary key,name text not null,email text not null,password_hash text,institution int not null references institutions,student_class text not null,division text not null,medium text not null,student_group text not null,roll_no text not null,academic_year text,status text default 'pending' check(status in ('pending','approved','rejected')),reviewed_by uuid references users, created_at timestamptz default now());
create unique index if not exists pending_email on student_signup_requests(email) where status='pending';
create table if not exists teacher_assignments(
 id serial primary key,teacher_id uuid not null references users,institution int not null references institutions,standard text not null,division text not null,medium text not null,subject text not null,unique(teacher_id,institution,standard,division,medium,subject));
create table if not exists tests(
 id serial primary key,test_code text unique not null,title text not null,teacher_id uuid not null references users,institution int not null references institutions,subject text not null,topic text,standard text not null,division text not null,medium text not null,student_group text not null,duration_minutes int not null check(duration_minutes>0),status text default 'draft' check(status in ('draft','published','archived')),shuffle_questions boolean default true,scheduled_at timestamptz,assigned_student_ids uuid[],created_at timestamptz default now());
alter table tests add column if not exists level text not null default 'boards' check(level in ('boards','neet','jee'));
alter table tests add column if not exists target_divisions text[];
create index if not exists class_tests on tests(institution,standard,division,medium,status);
create index if not exists author on tests(teacher_id);
create table if not exists pdf_documents(
 id uuid primary key default gen_random_uuid(),teacher_id uuid not null references users,filename text not null,storage_url text not null,page_count int not null default 1,file_data bytea not null,created_at timestamptz default now());
alter table pdf_documents add column if not exists question_pages int[];
create table if not exists questions(
 id serial primary key,test_id int not null references tests on delete cascade,question_text text not null,option_a text not null,option_b text not null,option_c text not null,option_d text not null,correct_answer text not null check(correct_answer in ('A','B','C','D')),explanation text,image_url text,order_index int not null,unique(test_id,order_index));
alter table questions add column if not exists pdf_source jsonb;
alter table questions add column if not exists pdf_id uuid references pdf_documents on delete set null;
alter table questions add column if not exists question_number int;
alter table questions add column if not exists page_number int;
alter table questions add column if not exists bbox jsonb;
alter table questions alter column correct_answer drop not null;
create unique index if not exists question_unique on questions(test_id,md5(lower(trim(question_text))));
create table if not exists attempts(
 id serial primary key,test_id int not null references tests on delete cascade,student_id uuid not null references users,score int not null,total_questions int not null,selected_answers jsonb not null,submitted_at timestamptz default now(),unique(test_id,student_id));
create index if not exists history on attempts(student_id,submitted_at);
create table if not exists in_progress_attempts(
 id serial primary key,test_id int not null references tests on delete cascade,student_id uuid not null references users,current_question_index int default 0,remaining_seconds int not null,selected_answers jsonb default '{}',deadline timestamptz not null,revision bigint default 0,updated_at timestamptz default now(),unique(test_id,student_id));
create index if not exists expiry on in_progress_attempts(deadline);
create table if not exists study_materials(
 id serial primary key,teacher_id uuid not null references users,teacher_name text not null,title text not null,description text,material_type text not null check(material_type in ('drive','youtube','link')),url text not null,subject text not null,standard text not null,division text not null,medium text not null,student_group text not null,institution int not null references institutions,academic_year text,assigned_student_ids uuid[],created_at timestamptz default now(),updated_at timestamptz default now());
create index if not exists library on study_materials(institution,medium,standard,division);
create table if not exists chat_conversations(
 id serial primary key,teacher_id uuid not null references users,student_id uuid not null references users,last_message_at timestamptz default now(),unread_count int default 0,unique(teacher_id,student_id));
create table if not exists chat_messages(
 id serial primary key,conversation_id int not null references chat_conversations on delete cascade,sender_id uuid not null references users,message_text text not null,attached_test_id int references tests on delete set null,is_read boolean default false,created_at timestamptz default now());
create index if not exists thread on chat_messages(conversation_id,id);
create table if not exists gemini_api_keys(
 id serial primary key,label text not null,api_key text not null,is_active boolean default true,added_by uuid references users,created_at timestamptz default now());
create table if not exists test_backups(id serial primary key,test_id int not null,snapshot jsonb not null,created_at timestamptz default now());
create table if not exists attempt_backups(id serial primary key,test_id int not null,snapshot jsonb not null,created_at timestamptz default now());
create or replace view student_performance_aggregates as select student_id,count(*)::int attempted,round(avg(100.0*score/total_questions),1) accuracy from attempts group by student_id;
create table if not exists audit_logs(id serial primary key,user_id uuid references users,action text not null,created_at timestamptz default now());
