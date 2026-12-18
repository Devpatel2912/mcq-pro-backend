insert into users(email,password_hash,role,name,must_change_password) values($1,$2,'admin','Administrator',true) on conflict(email) do nothing returning id;
