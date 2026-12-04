ALTER TABLE c2k_task_source
    ADD COLUMN directory_selection_id varchar(36) REFERENCES c2k_directory_selection(id);
