-- Match the users.roll uniqueness scope. Lock before reading both sets
-- so concurrent signups cannot reserve the same number.
create or replace function mcq_signup_roll(
  school_id integer, grade text, section_name text, language_name text
) returns text language plpgsql volatile as $$
declare
  next_roll text;
begin
  perform 1 from institutions where id = school_id for update;
  select (coalesce(max(r.roll_no::numeric), 0) + 1)::text into next_roll
  from (
    select roll_no from users
    where role='student' and institution=school_id and student_class=grade
      and division=section_name and medium=language_name
    union all
    select roll_no from student_signup_requests
    where status='pending' and institution=school_id and student_class=grade
      and division=section_name and medium=language_name
  ) r where r.roll_no ~ '^[0-9]+$';
  return next_roll;
end;
$$;
