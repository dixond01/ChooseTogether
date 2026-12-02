-- The file field's default label becomes "Choose One File", so people know
-- the form takes a single file. Projects still using the old default move too;
-- labels a manager changed are left alone.
alter table projects alter column file_label set default 'Choose One File';

update projects set file_label = 'Choose One File' where file_label = 'File';
