export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      assignment_groups: {
        Row: {
          assignment_id: string
          group_id: string
        }
        ComputedFields: never
        Insert: {
          assignment_id: string
          group_id: string
        }
        Update: {
          assignment_id?: string
          group_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "assignment_groups_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignment_groups_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "review_groups"
            referencedColumns: ["id"]
          },
        ]
      }
      assignments: {
        Row: {
          assigned_at: string
          assigned_by: string | null
          id: string
          member_id: string
          submission_id: string
        }
        ComputedFields: never
        Insert: {
          assigned_at?: string
          assigned_by?: string | null
          id?: string
          member_id: string
          submission_id: string
        }
        Update: {
          assigned_at?: string
          assigned_by?: string | null
          id?: string
          member_id?: string
          submission_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "assignments_assigned_by_fkey"
            columns: ["assigned_by"]
            isOneToOne: false
            referencedRelation: "project_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignments_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "project_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignments_submission_id_fkey"
            columns: ["submission_id"]
            isOneToOne: false
            referencedRelation: "submissions"
            referencedColumns: ["id"]
          },
        ]
      }
      decision_log: {
        Row: {
          changed_by: string | null
          created_at: string
          from_status: Database["public"]["Enums"]["submission_status"]
          id: string
          reason: string | null
          submission_id: string
          to_status: Database["public"]["Enums"]["submission_status"]
        }
        ComputedFields: never
        Insert: {
          changed_by?: string | null
          created_at?: string
          from_status: Database["public"]["Enums"]["submission_status"]
          id?: string
          reason?: string | null
          submission_id: string
          to_status: Database["public"]["Enums"]["submission_status"]
        }
        Update: {
          changed_by?: string | null
          created_at?: string
          from_status?: Database["public"]["Enums"]["submission_status"]
          id?: string
          reason?: string | null
          submission_id?: string
          to_status?: Database["public"]["Enums"]["submission_status"]
        }
        Relationships: [
          {
            foreignKeyName: "decision_log_changed_by_fkey"
            columns: ["changed_by"]
            isOneToOne: false
            referencedRelation: "project_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "decision_log_submission_id_fkey"
            columns: ["submission_id"]
            isOneToOne: false
            referencedRelation: "submissions"
            referencedColumns: ["id"]
          },
        ]
      }
      email_log: {
        Row: {
          body: string
          delivery_status: string
          error: string | null
          id: string
          kind: Database["public"]["Enums"]["email_kind"]
          provider_message_id: string | null
          recipient_email: string
          sent_at: string
          sent_by: string | null
          status_sent: Database["public"]["Enums"]["submission_status"]
          subject: string
          submission_id: string
        }
        ComputedFields: never
        Insert: {
          body: string
          delivery_status: string
          error?: string | null
          id?: string
          kind?: Database["public"]["Enums"]["email_kind"]
          provider_message_id?: string | null
          recipient_email: string
          sent_at?: string
          sent_by?: string | null
          status_sent: Database["public"]["Enums"]["submission_status"]
          subject: string
          submission_id: string
        }
        Update: {
          body?: string
          delivery_status?: string
          error?: string | null
          id?: string
          kind?: Database["public"]["Enums"]["email_kind"]
          provider_message_id?: string | null
          recipient_email?: string
          sent_at?: string
          sent_by?: string | null
          status_sent?: Database["public"]["Enums"]["submission_status"]
          subject?: string
          submission_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "email_log_sent_by_fkey"
            columns: ["sent_by"]
            isOneToOne: false
            referencedRelation: "project_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "email_log_submission_id_fkey"
            columns: ["submission_id"]
            isOneToOne: false
            referencedRelation: "submissions"
            referencedColumns: ["id"]
          },
        ]
      }
      email_templates: {
        Row: {
          body: string
          id: string
          project_id: string
          status: Database["public"]["Enums"]["submission_status"]
          subject: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          body: string
          id?: string
          project_id: string
          status: Database["public"]["Enums"]["submission_status"]
          subject: string
          updated_at?: string
        }
        Update: {
          body?: string
          id?: string
          project_id?: string
          status?: Database["public"]["Enums"]["submission_status"]
          subject?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "email_templates_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      media_files: {
        Row: {
          converted_key: string | null
          duration_seconds: number | null
          id: string
          kind: Database["public"]["Enums"]["media_kind"]
          original_deleted_at: string | null
          original_key: string
          original_mime: string
          original_size_bytes: number
          processing_status: Database["public"]["Enums"]["processing_status"]
          submission_id: string
        }
        ComputedFields: never
        Insert: {
          converted_key?: string | null
          duration_seconds?: number | null
          id?: string
          kind: Database["public"]["Enums"]["media_kind"]
          original_deleted_at?: string | null
          original_key: string
          original_mime: string
          original_size_bytes: number
          processing_status?: Database["public"]["Enums"]["processing_status"]
          submission_id: string
        }
        Update: {
          converted_key?: string | null
          duration_seconds?: number | null
          id?: string
          kind?: Database["public"]["Enums"]["media_kind"]
          original_deleted_at?: string | null
          original_key?: string
          original_mime?: string
          original_size_bytes?: number
          processing_status?: Database["public"]["Enums"]["processing_status"]
          submission_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "media_files_submission_id_fkey"
            columns: ["submission_id"]
            isOneToOne: true
            referencedRelation: "submissions"
            referencedColumns: ["id"]
          },
        ]
      }
      participant_emails: {
        Row: {
          email: string
          participant_id: string
        }
        ComputedFields: never
        Insert: {
          email: string
          participant_id: string
        }
        Update: {
          email?: string
          participant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "participant_emails_participant_id_fkey"
            columns: ["participant_id"]
            isOneToOne: true
            referencedRelation: "participants"
            referencedColumns: ["id"]
          },
        ]
      }
      participants: {
        Row: {
          id: string
          name: string
          position: number
          submission_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          name: string
          position: number
          submission_id: string
        }
        Update: {
          id?: string
          name?: string
          position?: number
          submission_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "participants_submission_id_fkey"
            columns: ["submission_id"]
            isOneToOne: false
            referencedRelation: "submissions"
            referencedColumns: ["id"]
          },
        ]
      }
      processing_jobs: {
        Row: {
          attempts: number
          created_at: string
          error: string | null
          finished_at: string | null
          id: string
          lease_until: string | null
          media_file_id: string
          mode: Database["public"]["Enums"]["job_mode"]
          requested_by: string | null
          status: Database["public"]["Enums"]["job_status"]
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          created_at?: string
          error?: string | null
          finished_at?: string | null
          id?: string
          lease_until?: string | null
          media_file_id: string
          mode?: Database["public"]["Enums"]["job_mode"]
          requested_by?: string | null
          status?: Database["public"]["Enums"]["job_status"]
        }
        Update: {
          attempts?: number
          created_at?: string
          error?: string | null
          finished_at?: string | null
          id?: string
          lease_until?: string | null
          media_file_id?: string
          mode?: Database["public"]["Enums"]["job_mode"]
          requested_by?: string | null
          status?: Database["public"]["Enums"]["job_status"]
        }
        Relationships: [
          {
            foreignKeyName: "processing_jobs_media_file_id_fkey"
            columns: ["media_file_id"]
            isOneToOne: false
            referencedRelation: "media_files"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "processing_jobs_requested_by_fkey"
            columns: ["requested_by"]
            isOneToOne: false
            referencedRelation: "project_members"
            referencedColumns: ["id"]
          },
        ]
      }
      project_fields: {
        Row: {
          archived_at: string | null
          created_at: string
          hidden_options: string[]
          id: string
          is_category: boolean
          label: string
          options: string[] | null
          placeholder: string | null
          position: number
          project_id: string
          required: boolean
          type: Database["public"]["Enums"]["field_type"]
        }
        ComputedFields: never
        Insert: {
          archived_at?: string | null
          created_at?: string
          hidden_options?: string[]
          id?: string
          is_category?: boolean
          label: string
          options?: string[] | null
          placeholder?: string | null
          position: number
          project_id: string
          required?: boolean
          type: Database["public"]["Enums"]["field_type"]
        }
        Update: {
          archived_at?: string | null
          created_at?: string
          hidden_options?: string[]
          id?: string
          is_category?: boolean
          label?: string
          options?: string[] | null
          placeholder?: string | null
          position?: number
          project_id?: string
          required?: boolean
          type?: Database["public"]["Enums"]["field_type"]
        }
        Relationships: [
          {
            foreignKeyName: "project_fields_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      project_members: {
        Row: {
          email: string
          id: string
          in_review_rotation: boolean
          invited_at: string
          project_id: string
          revoked_at: string | null
          role: Database["public"]["Enums"]["member_role"]
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          email: string
          id?: string
          in_review_rotation: boolean
          invited_at?: string
          project_id: string
          revoked_at?: string | null
          role?: Database["public"]["Enums"]["member_role"]
          user_id?: string | null
        }
        Update: {
          email?: string
          id?: string
          in_review_rotation?: boolean
          invited_at?: string
          project_id?: string
          revoked_at?: string | null
          role?: Database["public"]["Enums"]["member_role"]
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "project_members_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      project_requests: {
        Row: {
          created_at: string
          decided_at: string | null
          decision_note: string | null
          dismissed_at: string | null
          email: string
          id: string
          note: string
          project_id: string | null
          project_name: string
          settings: NonNullable<Json>
          slug: string
          status: Database["public"]["Enums"]["request_status"]
          submissions_close_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          decided_at?: string | null
          decision_note?: string | null
          dismissed_at?: string | null
          email: string
          id?: string
          note: string
          project_id?: string | null
          project_name: string
          settings?: NonNullable<Json>
          slug: string
          status?: Database["public"]["Enums"]["request_status"]
          submissions_close_at: string
          user_id: string
        }
        Update: {
          created_at?: string
          decided_at?: string | null
          decision_note?: string | null
          dismissed_at?: string | null
          email?: string
          id?: string
          note?: string
          project_id?: string | null
          project_name?: string
          settings?: NonNullable<Json>
          slug?: string
          status?: Database["public"]["Enums"]["request_status"]
          submissions_close_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "project_requests_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      projects: {
        Row: {
          accepted_kinds: Database["public"]["Enums"]["media_kind"][]
          agreement_text: string | null
          auto_assigned_at: string | null
          created_at: string
          decision_rule: Database["public"]["Enums"]["decision_rule"]
          description_label: string
          faq: NonNullable<Json>
          faq_enabled: boolean
          file_label: string
          file_requirement: Database["public"]["Enums"]["file_requirement"]
          id: string
          max_duration_seconds: number | null
          max_participants: number | null
          name: string
          participant_label: string
          participants_label: string
          project_type: Database["public"]["Enums"]["project_type"]
          results_sending_until: string | null
          results_sent_at: string | null
          retention_grace_days: number
          retention_policy: Database["public"]["Enums"]["retention_policy"]
          reviewers_per_submission: number
          score_required: boolean
          show_enabled: boolean | null
          slug: string
          submissions_close_at: string
          target_show_seconds: number | null
          title_label: string
        }
        ComputedFields: never
        Insert: {
          accepted_kinds?: Database["public"]["Enums"]["media_kind"][]
          agreement_text?: string | null
          auto_assigned_at?: string | null
          created_at?: string
          decision_rule?: Database["public"]["Enums"]["decision_rule"]
          description_label?: string
          faq?: NonNullable<Json>
          faq_enabled?: boolean
          file_label?: string
          file_requirement?: Database["public"]["Enums"]["file_requirement"]
          id?: string
          max_duration_seconds?: number | null
          max_participants?: number | null
          name: string
          participant_label?: string
          participants_label?: string
          project_type?: Database["public"]["Enums"]["project_type"]
          results_sending_until?: string | null
          results_sent_at?: string | null
          retention_grace_days?: number
          retention_policy?: Database["public"]["Enums"]["retention_policy"]
          reviewers_per_submission?: number
          score_required?: boolean
          show_enabled?: never
          slug: string
          submissions_close_at: string
          target_show_seconds?: number | null
          title_label?: string
        }
        Update: {
          accepted_kinds?: Database["public"]["Enums"]["media_kind"][]
          agreement_text?: string | null
          auto_assigned_at?: string | null
          created_at?: string
          decision_rule?: Database["public"]["Enums"]["decision_rule"]
          description_label?: string
          faq?: NonNullable<Json>
          faq_enabled?: boolean
          file_label?: string
          file_requirement?: Database["public"]["Enums"]["file_requirement"]
          id?: string
          max_duration_seconds?: number | null
          max_participants?: number | null
          name?: string
          participant_label?: string
          participants_label?: string
          project_type?: Database["public"]["Enums"]["project_type"]
          results_sending_until?: string | null
          results_sent_at?: string | null
          retention_grace_days?: number
          retention_policy?: Database["public"]["Enums"]["retention_policy"]
          reviewers_per_submission?: number
          score_required?: boolean
          show_enabled?: never
          slug?: string
          submissions_close_at?: string
          target_show_seconds?: number | null
          title_label?: string
        }
        Relationships: []
      }
      review_group_members: {
        Row: {
          group_id: string
          member_id: string
        }
        ComputedFields: never
        Insert: {
          group_id: string
          member_id: string
        }
        Update: {
          group_id?: string
          member_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "review_group_members_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "review_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "review_group_members_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "project_members"
            referencedColumns: ["id"]
          },
        ]
      }
      review_group_tags: {
        Row: {
          group_id: string
          tag_id: string
        }
        ComputedFields: never
        Insert: {
          group_id: string
          tag_id: string
        }
        Update: {
          group_id?: string
          tag_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "review_group_tags_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "review_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "review_group_tags_tag_id_fkey"
            columns: ["tag_id"]
            isOneToOne: true
            referencedRelation: "tags"
            referencedColumns: ["id"]
          },
        ]
      }
      review_groups: {
        Row: {
          created_at: string
          id: string
          name: string
          project_id: string
          untagged: boolean
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          name: string
          project_id: string
          untagged?: boolean
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          project_id?: string
          untagged?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "review_groups_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      reviewer_changes: {
        Row: {
          changed_by: string | null
          created_at: string
          id: string
          kind: string
          new_member_id: string | null
          old_member_id: string | null
          reason: string | null
          submission_id: string
          vote_choice: Database["public"]["Enums"]["vote_choice"] | null
          vote_notes: string | null
          vote_restored: boolean
          vote_score: number | null
          voted_at: string | null
        }
        ComputedFields: never
        Insert: {
          changed_by?: string | null
          created_at?: string
          id?: string
          kind: string
          new_member_id?: string | null
          old_member_id?: string | null
          reason?: string | null
          submission_id: string
          vote_choice?: Database["public"]["Enums"]["vote_choice"] | null
          vote_notes?: string | null
          vote_restored?: boolean
          vote_score?: number | null
          voted_at?: string | null
        }
        Update: {
          changed_by?: string | null
          created_at?: string
          id?: string
          kind?: string
          new_member_id?: string | null
          old_member_id?: string | null
          reason?: string | null
          submission_id?: string
          vote_choice?: Database["public"]["Enums"]["vote_choice"] | null
          vote_notes?: string | null
          vote_restored?: boolean
          vote_score?: number | null
          voted_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "reviewer_changes_changed_by_fkey"
            columns: ["changed_by"]
            isOneToOne: false
            referencedRelation: "project_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reviewer_changes_new_member_id_fkey"
            columns: ["new_member_id"]
            isOneToOne: false
            referencedRelation: "project_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reviewer_changes_old_member_id_fkey"
            columns: ["old_member_id"]
            isOneToOne: false
            referencedRelation: "project_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reviewer_changes_submission_id_fkey"
            columns: ["submission_id"]
            isOneToOne: false
            referencedRelation: "submissions"
            referencedColumns: ["id"]
          },
        ]
      }
      site_admins: {
        Row: {
          added_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          added_at?: string
          user_id: string
        }
        Update: {
          added_at?: string
          user_id?: string
        }
        Relationships: []
      }
      submission_answers: {
        Row: {
          field_id: string
          submission_id: string
          value_bool: boolean | null
          value_date: string | null
          value_number: number | null
          value_options: string[] | null
          value_text: string | null
        }
        ComputedFields: never
        Insert: {
          field_id: string
          submission_id: string
          value_bool?: boolean | null
          value_date?: string | null
          value_number?: number | null
          value_options?: string[] | null
          value_text?: string | null
        }
        Update: {
          field_id?: string
          submission_id?: string
          value_bool?: boolean | null
          value_date?: string | null
          value_number?: number | null
          value_options?: string[] | null
          value_text?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "submission_answers_field_id_fkey"
            columns: ["field_id"]
            isOneToOne: false
            referencedRelation: "project_fields"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "submission_answers_submission_id_fkey"
            columns: ["submission_id"]
            isOneToOne: false
            referencedRelation: "submissions"
            referencedColumns: ["id"]
          },
        ]
      }
      submission_tags: {
        Row: {
          category: boolean
          created_at: string
          discarded_at: string | null
          id: string
          member_id: string | null
          submission_id: string
          tag_id: string
        }
        ComputedFields: never
        Insert: {
          category?: boolean
          created_at?: string
          discarded_at?: string | null
          id?: string
          member_id?: string | null
          submission_id: string
          tag_id: string
        }
        Update: {
          category?: boolean
          created_at?: string
          discarded_at?: string | null
          id?: string
          member_id?: string | null
          submission_id?: string
          tag_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "submission_tags_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "project_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "submission_tags_submission_id_fkey"
            columns: ["submission_id"]
            isOneToOne: false
            referencedRelation: "submissions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "submission_tags_tag_id_fkey"
            columns: ["tag_id"]
            isOneToOne: false
            referencedRelation: "tags"
            referencedColumns: ["id"]
          },
        ]
      }
      submissions: {
        Row: {
          act_title: string
          agreed_at: string
          description: string
          id: string
          last_emailed_status:
            | Database["public"]["Enums"]["submission_status"]
            | null
          project_id: string
          status: Database["public"]["Enums"]["submission_status"]
          submitted_at: string
        }
        ComputedFields: never
        Insert: {
          act_title: string
          agreed_at: string
          description: string
          id?: string
          last_emailed_status?:
            | Database["public"]["Enums"]["submission_status"]
            | null
          project_id: string
          status?: Database["public"]["Enums"]["submission_status"]
          submitted_at?: string
        }
        Update: {
          act_title?: string
          agreed_at?: string
          description?: string
          id?: string
          last_emailed_status?:
            | Database["public"]["Enums"]["submission_status"]
            | null
          project_id?: string
          status?: Database["public"]["Enums"]["submission_status"]
          submitted_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "submissions_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      tags: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          name: string
          project_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          name: string
          project_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          name?: string
          project_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "tags_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "project_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tags_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      votes: {
        Row: {
          assignment_id: string
          choice: Database["public"]["Enums"]["vote_choice"]
          discarded_at: string | null
          id: string
          notes: string | null
          score: number | null
          updated_at: string
          voted_at: string
        }
        ComputedFields: never
        Insert: {
          assignment_id: string
          choice: Database["public"]["Enums"]["vote_choice"]
          discarded_at?: string | null
          id?: string
          notes?: string | null
          score?: number | null
          updated_at?: string
          voted_at?: string
        }
        Update: {
          assignment_id?: string
          choice?: Database["public"]["Enums"]["vote_choice"]
          discarded_at?: string | null
          id?: string
          notes?: string | null
          score?: number | null
          updated_at?: string
          voted_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "votes_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: true
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      add_default_email_templates: {
        Args: { p_project_id: string }
        Returns: undefined
      }
      add_project_invites: {
        Args: { p_owner_email: string; p_project_id: string; p_settings: Json }
        Returns: undefined
      }
      add_reviewer: {
        Args: {
          p_member_id: string
          p_reason?: string
          p_submission_id: string
        }
        Returns: undefined
      }
      add_tag: {
        Args: { p_name: string; p_project_id: string }
        Returns: string
      }
      apply_decision_rule: {
        Args: {
          p_choices: Database["public"]["Enums"]["vote_choice"][]
          p_rule: Database["public"]["Enums"]["decision_rule"]
        }
        Returns: Record<string, unknown>
      }
      apply_project_settings: {
        Args: { p_owner_id: string; p_project_id: string; p_settings: Json }
        Returns: undefined
      }
      assign_due_projects: { Args: Record<PropertyKey, never>; Returns: number }
      assign_project: {
        Args: { p_project_id: string }
        Returns: {
          assigned_count: number
          short_count: number
        }[]
      }
      assign_submissions: {
        Args: { p_project_id: string }
        Returns: {
          assigned_count: number
          short_count: number
        }[]
      }
      assignment_started: { Args: { p_project_id: string }; Returns: boolean }
      begin_follow_up_send: { Args: { p_project_id: string }; Returns: string }
      begin_results_send: { Args: { p_project_id: string }; Returns: string }
      can_review: {
        Args: { p_member_id: string; p_submission_id: string }
        Returns: boolean
      }
      can_see_votes: { Args: { p_submission_id: string }; Returns: boolean }
      category_tag_ids: { Args: { p_project_id: string }; Returns: string[] }
      claim_expired_originals: {
        Args: { p_limit?: number }
        Returns: {
          media_file_id: string
          original_key: string
        }[]
      }
      claim_job: {
        Args: { p_job_id: string; p_lease_seconds?: number }
        Returns: {
          attempts: number
          job_id: string
          kind: Database["public"]["Enums"]["media_kind"]
          media_file_id: string
          mode: Database["public"]["Enums"]["job_mode"]
          needs_conversion: boolean
          original_deleted: boolean
          original_key: string
          original_mime: string
          original_size_bytes: number
        }[]
      }
      claim_memberships: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      complete_upload: {
        Args: { p_job_id: string }
        Returns: Database["public"]["Enums"]["job_status"]
      }
      create_project: {
        Args: {
          p_name: string
          p_settings?: Json
          p_slug: string
          p_submissions_close_at: string
        }
        Returns: {
          accepted_kinds: Database["public"]["Enums"]["media_kind"][]
          agreement_text: string | null
          auto_assigned_at: string | null
          created_at: string
          decision_rule: Database["public"]["Enums"]["decision_rule"]
          description_label: string
          faq: NonNullable<Json>
          faq_enabled: boolean
          file_label: string
          file_requirement: Database["public"]["Enums"]["file_requirement"]
          id: string
          max_duration_seconds: number | null
          max_participants: number | null
          name: string
          participant_label: string
          participants_label: string
          project_type: Database["public"]["Enums"]["project_type"]
          results_sending_until: string | null
          results_sent_at: string | null
          retention_grace_days: number
          retention_policy: Database["public"]["Enums"]["retention_policy"]
          reviewers_per_submission: number
          score_required: boolean
          show_enabled: boolean | null
          slug: string
          submissions_close_at: string
          target_show_seconds: number | null
          title_label: string
        }
        SetofOptions: {
          from: "*"
          to: "projects"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      create_submission: {
        Args: {
          p_agreed: boolean
          p_answers: Json
          p_description: string
          p_file: Json
          p_participants: Json
          p_project_id: string
          p_title: string
        }
        Returns: {
          job_id: string
          media_file_id: string
          original_key: string
          submission_id: string
        }[]
      }
      decide_project_request: {
        Args: { p_approve: boolean; p_note?: string; p_request_id: string }
        Returns: {
          created_at: string
          decided_at: string | null
          decision_note: string | null
          dismissed_at: string | null
          email: string
          id: string
          note: string
          project_id: string | null
          project_name: string
          settings: NonNullable<Json>
          slug: string
          status: Database["public"]["Enums"]["request_status"]
          submissions_close_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "project_requests"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      decide_submission: {
        Args: { p_submission_id: string }
        Returns: undefined
      }
      default_email_template: {
        Args: {
          p_status: Database["public"]["Enums"]["submission_status"]
          p_type: Database["public"]["Enums"]["project_type"]
        }
        Returns: {
          body: string
          subject: string
        }[]
      }
      delete_project: {
        Args: { p_project_id: string }
        Returns: {
          converted_key: string
          original_key: string
        }[]
      }
      delete_submission: {
        Args: { p_submission_id: string }
        Returns: {
          converted_key: string
          original_key: string
        }[]
      }
      dismiss_project_request: {
        Args: { p_request_id: string }
        Returns: undefined
      }
      end_results_send: {
        Args: { p_any_sent: boolean; p_project_id: string }
        Returns: undefined
      }
      finish_job: {
        Args: {
          p_converted_key?: string
          p_duration_seconds?: number
          p_error?: string
          p_job_id: string
          p_ok: boolean
        }
        Returns: boolean
      }
      follow_ups_needed: {
        Args: { p_project_id: string }
        Returns: {
          recipient_email: string
          status_now: Database["public"]["Enums"]["submission_status"]
          status_sent: Database["public"]["Enums"]["submission_status"]
          submission_id: string
        }[]
      }
      get_public_faq: {
        Args: { p_slug: string }
        Returns: {
          faq: Json
          name: string
        }[]
      }
      get_public_form: {
        Args: { p_slug: string }
        Returns: {
          accepted_kinds: Database["public"]["Enums"]["media_kind"][]
          agreement_text: string
          description_label: string
          file_label: string
          file_requirement: Database["public"]["Enums"]["file_requirement"]
          is_open: boolean
          max_duration_seconds: number
          max_participants: number
          name: string
          organizer_email: string
          participant_label: string
          participants_label: string
          project_id: string
          submissions_close_at: string
          title_label: string
        }[]
      }
      get_public_form_fields: {
        Args: { p_slug: string }
        Returns: {
          id: string
          label: string
          options: string[]
          placeholder: string
          required: boolean
          type: Database["public"]["Enums"]["field_type"]
        }[]
      }
      group_mode: { Args: { p_project_id: string }; Returns: boolean }
      insert_project_with_owner: {
        Args: {
          p_name: string
          p_owner_email: string
          p_owner_id: string
          p_settings?: Json
          p_slug: string
          p_submissions_close_at: string
        }
        Returns: {
          accepted_kinds: Database["public"]["Enums"]["media_kind"][]
          agreement_text: string | null
          auto_assigned_at: string | null
          created_at: string
          decision_rule: Database["public"]["Enums"]["decision_rule"]
          description_label: string
          faq: NonNullable<Json>
          faq_enabled: boolean
          file_label: string
          file_requirement: Database["public"]["Enums"]["file_requirement"]
          id: string
          max_duration_seconds: number | null
          max_participants: number | null
          name: string
          participant_label: string
          participants_label: string
          project_type: Database["public"]["Enums"]["project_type"]
          results_sending_until: string | null
          results_sent_at: string | null
          retention_grace_days: number
          retention_policy: Database["public"]["Enums"]["retention_policy"]
          reviewers_per_submission: number
          score_required: boolean
          show_enabled: boolean | null
          slug: string
          submissions_close_at: string
          target_show_seconds: number | null
          title_label: string
        }
        SetofOptions: {
          from: "*"
          to: "projects"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      invoke_job_sweep: { Args: Record<PropertyKey, never>; Returns: number }
      is_category_tag: { Args: { p_tag_id: string }; Returns: boolean }
      is_final_status: {
        Args: { p_status: Database["public"]["Enums"]["submission_status"] }
        Returns: boolean
      }
      is_manager: { Args: { p_project_id: string }; Returns: boolean }
      is_member: { Args: { p_project_id: string }; Returns: boolean }
      is_site_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_valid_faq: { Args: { p_faq: Json }; Returns: boolean }
      my_member_id: { Args: { p_project_id: string }; Returns: string }
      my_role: {
        Args: { p_project_id: string }
        Returns: Database["public"]["Enums"]["member_role"]
      }
      needs_conversion: {
        Args: {
          p_key: string
          p_kind: Database["public"]["Enums"]["media_kind"]
          p_mime: string
        }
        Returns: boolean
      }
      pick_reviewer: { Args: { p_submission_id: string }; Returns: string }
      place_reviewer: {
        Args: { p_by: string; p_member_id: string; p_submission_id: string }
        Returns: boolean
      }
      removed_vote: {
        Args: { p_member_id: string; p_submission_id: string }
        Returns: {
          changed_by: string | null
          created_at: string
          id: string
          kind: string
          new_member_id: string | null
          old_member_id: string | null
          reason: string | null
          submission_id: string
          vote_choice: Database["public"]["Enums"]["vote_choice"] | null
          vote_notes: string | null
          vote_restored: boolean
          vote_score: number | null
          voted_at: string | null
        }
        SetofOptions: {
          from: "*"
          to: "reviewer_changes"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      reopen_for_review: {
        Args: {
          p_reason: string
          p_status: Database["public"]["Enums"]["submission_status"]
          p_submission_id: string
        }
        Returns: undefined
      }
      reorder_project_fields: {
        Args: { p_ids: string[]; p_project_id: string }
        Returns: undefined
      }
      request_reprocess: { Args: { p_submission_id: string }; Returns: string }
      restore_original: {
        Args: { p_media_file_id: string }
        Returns: undefined
      }
      results_email_status: {
        Args: { p_project_id: string }
        Returns: {
          failed: number
          recipients: number
          sent: number
          submission_id: string
        }[]
      }
      reviewer_options: {
        Args: { p_submission_id: string }
        Returns: {
          assignment_count: number
          email: string
          member_id: string
          restored_vote: Database["public"]["Enums"]["vote_choice"]
          was_on_act: boolean
        }[]
      }
      set_submission_categories: {
        Args: { p_submission_id: string; p_tag_ids: string[] }
        Returns: undefined
      }
      set_submission_status: {
        Args: {
          p_expected_status?: Database["public"]["Enums"]["submission_status"]
          p_reason?: string
          p_status: Database["public"]["Enums"]["submission_status"]
          p_submission_id: string
        }
        Returns: undefined
      }
      start_reviewer_change: {
        Args: { p_member_id: string; p_submission_id: string }
        Returns: Record<string, unknown>
      }
      submission_groups: {
        Args: { p_submission_id: string }
        Returns: string[]
      }
      swap_reviewer: {
        Args: {
          p_assignment_id: string
          p_new_member_id: string
          p_reason?: string
        }
        Returns: undefined
      }
      sweep_jobs: {
        Args: {
          p_limit?: number
          p_max_attempts?: number
          p_queued_grace?: string
        }
        Returns: string[]
      }
      sync_project_groups: {
        Args: { p_project_id: string }
        Returns: undefined
      }
      sync_review_groups: {
        Args: { p_reason?: string; p_submission_id: string }
        Returns: Record<string, unknown>
      }
    }
    Enums: {
      decision_rule: "any_disagreement_to_owner" | "majority"
      email_kind: "results" | "follow_up"
      field_type:
        | "short_text"
        | "long_text"
        | "number"
        | "choice"
        | "multi_choice"
        | "checkbox"
        | "date"
      file_requirement: "required" | "optional" | "none"
      job_mode: "standard" | "safe"
      job_status: "awaiting_upload" | "queued" | "running" | "done" | "failed"
      media_kind: "video" | "audio" | "image" | "text"
      member_role: "owner" | "co_manager" | "member"
      processing_status: "pending" | "ready" | "failed"
      project_type: "show" | "contest" | "applications" | "other"
      request_status: "pending" | "approved" | "denied"
      retention_policy: "after_conversion" | "until_results_sent" | "forever"
      submission_status:
        | "submitted"
        | "in_review"
        | "pending_decision"
        | "selected"
        | "waitlisted"
        | "not_selected"
      vote_choice: "selected" | "waitlisted" | "not_selected" | "maybe"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {
      decision_rule: ["any_disagreement_to_owner", "majority"],
      email_kind: ["results", "follow_up"],
      field_type: [
        "short_text",
        "long_text",
        "number",
        "choice",
        "multi_choice",
        "checkbox",
        "date",
      ],
      file_requirement: ["required", "optional", "none"],
      job_mode: ["standard", "safe"],
      job_status: ["awaiting_upload", "queued", "running", "done", "failed"],
      media_kind: ["video", "audio", "image", "text"],
      member_role: ["owner", "co_manager", "member"],
      processing_status: ["pending", "ready", "failed"],
      project_type: ["show", "contest", "applications", "other"],
      request_status: ["pending", "approved", "denied"],
      retention_policy: ["after_conversion", "until_results_sent", "forever"],
      submission_status: [
        "submitted",
        "in_review",
        "pending_decision",
        "selected",
        "waitlisted",
        "not_selected",
      ],
      vote_choice: ["selected", "waitlisted", "not_selected", "maybe"],
    },
  },
} as const
