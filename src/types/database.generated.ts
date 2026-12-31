export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      activity_logs: {
        Row: {
          action: string
          actor_id: string | null
          branch_id: string | null
          created_at: string
          entity_id: string
          entity_type: string
          id: string
          new_values: Json | null
          organization_id: string
          previous_values: Json | null
          recorded_actor_id: string | null
        }
        Insert: {
          action: string
          actor_id?: string | null
          branch_id?: string | null
          created_at?: string
          entity_id: string
          entity_type: string
          id?: string
          new_values?: Json | null
          organization_id: string
          previous_values?: Json | null
          recorded_actor_id?: string | null
        }
        Update: {
          action?: string
          actor_id?: string | null
          branch_id?: string | null
          created_at?: string
          entity_id?: string
          entity_type?: string
          id?: string
          new_values?: Json | null
          organization_id?: string
          previous_values?: Json | null
          recorded_actor_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "activity_logs_organization_branch_fkey"
            columns: ["organization_id", "branch_id"]
            isOneToOne: false
            referencedRelation: "organization_branches"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "activity_logs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      asset_photos: {
        Row: {
          archived_at: string | null
          archived_by: string | null
          caption: string | null
          file_name: string
          id: string
          is_cover: boolean
          mime_type: string
          organization_id: string
          property_id: string
          size_bytes: number
          sort_order: number
          storage_path: string
          taken_at: string | null
          unit_id: string | null
          uploaded_at: string
          uploaded_by: string | null
        }
        Insert: {
          archived_at?: string | null
          archived_by?: string | null
          caption?: string | null
          file_name: string
          id?: string
          is_cover?: boolean
          mime_type: string
          organization_id: string
          property_id: string
          size_bytes: number
          sort_order?: number
          storage_path: string
          taken_at?: string | null
          unit_id?: string | null
          uploaded_at?: string
          uploaded_by?: string | null
        }
        Update: {
          archived_at?: string | null
          archived_by?: string | null
          caption?: string | null
          file_name?: string
          id?: string
          is_cover?: boolean
          mime_type?: string
          organization_id?: string
          property_id?: string
          size_bytes?: number
          sort_order?: number
          storage_path?: string
          taken_at?: string | null
          unit_id?: string | null
          uploaded_at?: string
          uploaded_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "asset_photos_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "asset_photos_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "asset_photos_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["property_id"]
          },
          {
            foreignKeyName: "asset_photos_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      deposit_rent_allocations: {
        Row: {
          amount: number
          application_id: string
          created_at: string
          created_by: string
          id: string
          invoice_id: string
          invoice_line_id: string
          organization_id: string
          property_id: string
          reversal_of_allocation_id: string | null
          signed_amount: number | null
        }
        Insert: {
          amount: number
          application_id: string
          created_at?: string
          created_by: string
          id?: string
          invoice_id: string
          invoice_line_id: string
          organization_id: string
          property_id: string
          reversal_of_allocation_id?: string | null
          signed_amount?: number | null
        }
        Update: {
          amount?: number
          application_id?: string
          created_at?: string
          created_by?: string
          id?: string
          invoice_id?: string
          invoice_line_id?: string
          organization_id?: string
          property_id?: string
          reversal_of_allocation_id?: string | null
          signed_amount?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "deposit_rent_allocations_invoice_line_id_fkey"
            columns: ["invoice_line_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_line_balances"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deposit_rent_allocations_invoice_line_id_fkey"
            columns: ["invoice_line_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_lines"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deposit_rent_allocations_organization_id_application_id_pr_fkey"
            columns: [
              "organization_id",
              "application_id",
              "property_id",
              "invoice_id",
            ]
            isOneToOne: false
            referencedRelation: "deposit_rent_applications"
            referencedColumns: [
              "organization_id",
              "id",
              "property_id",
              "invoice_id",
            ]
          },
          {
            foreignKeyName: "deposit_rent_allocations_reversal_of_allocation_id_fkey"
            columns: ["reversal_of_allocation_id"]
            isOneToOne: true
            referencedRelation: "deposit_rent_allocations"
            referencedColumns: ["id"]
          },
        ]
      }
      deposit_rent_applications: {
        Row: {
          amount: number
          created_at: string
          created_by: string
          currency: Database["public"]["Enums"]["currency_code"]
          custodian: string
          custody_confirmation_id: string
          deposit_event_id: string
          id: string
          invoice_id: string
          lease_deposit_id: string
          liability_account_id: string
          organization_id: string
          owner_person_id: string | null
          property_id: string
          reason: string
          reversal_of_application_id: string | null
          settlement_date: string
          unit_id: string | null
        }
        Insert: {
          amount: number
          created_at?: string
          created_by: string
          currency: Database["public"]["Enums"]["currency_code"]
          custodian: string
          custody_confirmation_id: string
          deposit_event_id: string
          id?: string
          invoice_id: string
          lease_deposit_id: string
          liability_account_id: string
          organization_id: string
          owner_person_id?: string | null
          property_id: string
          reason: string
          reversal_of_application_id?: string | null
          settlement_date: string
          unit_id?: string | null
        }
        Update: {
          amount?: number
          created_at?: string
          created_by?: string
          currency?: Database["public"]["Enums"]["currency_code"]
          custodian?: string
          custody_confirmation_id?: string
          deposit_event_id?: string
          id?: string
          invoice_id?: string
          lease_deposit_id?: string
          liability_account_id?: string
          organization_id?: string
          owner_person_id?: string | null
          property_id?: string
          reason?: string
          reversal_of_application_id?: string | null
          settlement_date?: string
          unit_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "deposit_rent_applications_custody_confirmation_id_fkey"
            columns: ["custody_confirmation_id"]
            isOneToOne: false
            referencedRelation: "deposit_rent_custody_confirmations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deposit_rent_applications_deposit_event_id_fkey"
            columns: ["deposit_event_id"]
            isOneToOne: true
            referencedRelation: "lease_deposit_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deposit_rent_applications_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_balances"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deposit_rent_applications_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deposit_rent_applications_lease_deposit_id_fkey"
            columns: ["lease_deposit_id"]
            isOneToOne: false
            referencedRelation: "lease_deposits"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deposit_rent_applications_liability_account_id_fkey"
            columns: ["liability_account_id"]
            isOneToOne: false
            referencedRelation: "finance_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deposit_rent_applications_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deposit_rent_applications_owner_person_id_fkey"
            columns: ["owner_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deposit_rent_applications_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deposit_rent_applications_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["property_id"]
          },
          {
            foreignKeyName: "deposit_rent_applications_reversal_of_application_id_fkey"
            columns: ["reversal_of_application_id"]
            isOneToOne: true
            referencedRelation: "deposit_rent_applications"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deposit_rent_applications_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      deposit_rent_custody_confirmations: {
        Row: {
          confirmed_on: string
          created_at: string
          created_by: string
          custodian: string
          evidence_reference: string
          id: string
          lease_deposit_id: string
          liability_account_id: string
          organization_id: string
          owner_person_id: string | null
          property_id: string
          verified_held_amount: number
        }
        Insert: {
          confirmed_on: string
          created_at?: string
          created_by: string
          custodian: string
          evidence_reference: string
          id?: string
          lease_deposit_id: string
          liability_account_id: string
          organization_id: string
          owner_person_id?: string | null
          property_id: string
          verified_held_amount: number
        }
        Update: {
          confirmed_on?: string
          created_at?: string
          created_by?: string
          custodian?: string
          evidence_reference?: string
          id?: string
          lease_deposit_id?: string
          liability_account_id?: string
          organization_id?: string
          owner_person_id?: string | null
          property_id?: string
          verified_held_amount?: number
        }
        Relationships: [
          {
            foreignKeyName: "deposit_rent_custody_confirmations_lease_deposit_id_fkey"
            columns: ["lease_deposit_id"]
            isOneToOne: true
            referencedRelation: "lease_deposits"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deposit_rent_custody_confirmations_liability_account_id_fkey"
            columns: ["liability_account_id"]
            isOneToOne: false
            referencedRelation: "finance_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deposit_rent_custody_confirmations_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deposit_rent_custody_confirmations_owner_person_id_fkey"
            columns: ["owner_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deposit_rent_custody_confirmations_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deposit_rent_custody_confirmations_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["property_id"]
          },
        ]
      }
      deposit_rent_owner_bridges: {
        Row: {
          allocation_set_id: string
          application_id: string
          created_at: string
          created_by: string
          custody_signed_amount: number
          ips_held_signed_amount: number
          liability_account_id: string
          organization_id: string
          owner_person_id: string
          property_owner_id: string
        }
        Insert: {
          allocation_set_id: string
          application_id: string
          created_at?: string
          created_by: string
          custody_signed_amount: number
          ips_held_signed_amount: number
          liability_account_id: string
          organization_id: string
          owner_person_id: string
          property_owner_id: string
        }
        Update: {
          allocation_set_id?: string
          application_id?: string
          created_at?: string
          created_by?: string
          custody_signed_amount?: number
          ips_held_signed_amount?: number
          liability_account_id?: string
          organization_id?: string
          owner_person_id?: string
          property_owner_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "deposit_rent_owner_bridges_allocation_set_id_fkey"
            columns: ["allocation_set_id"]
            isOneToOne: true
            referencedRelation: "owner_event_allocation_sets"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deposit_rent_owner_bridges_application_id_fkey"
            columns: ["application_id"]
            isOneToOne: true
            referencedRelation: "deposit_rent_applications"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deposit_rent_owner_bridges_liability_account_id_fkey"
            columns: ["liability_account_id"]
            isOneToOne: false
            referencedRelation: "finance_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deposit_rent_owner_bridges_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deposit_rent_owner_bridges_owner_person_id_fkey"
            columns: ["owner_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deposit_rent_owner_bridges_property_owner_id_fkey"
            columns: ["property_owner_id"]
            isOneToOne: false
            referencedRelation: "property_owners"
            referencedColumns: ["id"]
          },
        ]
      }
      documents: {
        Row: {
          archived_at: string | null
          archived_by: string | null
          branch_id: string | null
          category: string
          content_sha256: string | null
          file_name: string
          id: string
          lease_id: string | null
          ledger_entry_id: string | null
          mime_type: string
          organization_id: string
          property_id: string | null
          size_bytes: number
          storage_path: string
          task_id: string | null
          tenant_request_id: string | null
          timeline_event_id: string | null
          unit_id: string | null
          uploaded_at: string
          uploaded_by: string | null
        }
        Insert: {
          archived_at?: string | null
          archived_by?: string | null
          branch_id?: string | null
          category: string
          content_sha256?: string | null
          file_name: string
          id?: string
          lease_id?: string | null
          ledger_entry_id?: string | null
          mime_type: string
          organization_id: string
          property_id?: string | null
          size_bytes: number
          storage_path: string
          task_id?: string | null
          tenant_request_id?: string | null
          timeline_event_id?: string | null
          unit_id?: string | null
          uploaded_at?: string
          uploaded_by?: string | null
        }
        Update: {
          archived_at?: string | null
          archived_by?: string | null
          branch_id?: string | null
          category?: string
          content_sha256?: string | null
          file_name?: string
          id?: string
          lease_id?: string | null
          ledger_entry_id?: string | null
          mime_type?: string
          organization_id?: string
          property_id?: string | null
          size_bytes?: number
          storage_path?: string
          task_id?: string | null
          tenant_request_id?: string | null
          timeline_event_id?: string | null
          unit_id?: string | null
          uploaded_at?: string
          uploaded_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "documents_lease_id_fkey"
            columns: ["lease_id"]
            isOneToOne: false
            referencedRelation: "current_leases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "documents_lease_id_fkey"
            columns: ["lease_id"]
            isOneToOne: false
            referencedRelation: "leases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "documents_ledger_entry_id_fkey"
            columns: ["ledger_entry_id"]
            isOneToOne: false
            referencedRelation: "ledger_entries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "documents_organization_branch_fkey"
            columns: ["organization_id", "branch_id"]
            isOneToOne: false
            referencedRelation: "organization_branches"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "documents_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "documents_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "documents_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["property_id"]
          },
          {
            foreignKeyName: "documents_task_fk"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "documents_tenant_request_fk"
            columns: ["tenant_request_id"]
            isOneToOne: false
            referencedRelation: "tenant_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "documents_timeline_event_id_fkey"
            columns: ["timeline_event_id"]
            isOneToOne: false
            referencedRelation: "timeline_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "documents_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      expense_customer_adjustments: {
        Row: {
          adjustment_date: string
          amount: number
          audit_actors: Json | null
          created_at: string
          created_by: string
          currency: Database["public"]["Enums"]["currency_code"]
          id: string
          organization_id: string
          owner_invoice_id: string | null
          property_id: string
          reason: string
          responsibility: string
          responsibility_id: string
          submission_id: string
          tenant_income_item_id: string | null
          tenant_invoice_id: string | null
        }
        Insert: {
          adjustment_date: string
          amount: number
          audit_actors?: Json | null
          created_at?: string
          created_by: string
          currency: Database["public"]["Enums"]["currency_code"]
          id?: string
          organization_id: string
          owner_invoice_id?: string | null
          property_id: string
          reason: string
          responsibility: string
          responsibility_id: string
          submission_id: string
          tenant_income_item_id?: string | null
          tenant_invoice_id?: string | null
        }
        Update: {
          adjustment_date?: string
          amount?: number
          audit_actors?: Json | null
          created_at?: string
          created_by?: string
          currency?: Database["public"]["Enums"]["currency_code"]
          id?: string
          organization_id?: string
          owner_invoice_id?: string | null
          property_id?: string
          reason?: string
          responsibility?: string
          responsibility_id?: string
          submission_id?: string
          tenant_income_item_id?: string | null
          tenant_invoice_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "expense_customer_adjustments_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expense_customer_adjustments_owner_invoice_fkey"
            columns: ["organization_id", "owner_invoice_id"]
            isOneToOne: false
            referencedRelation: "owner_invoice_balances"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "expense_customer_adjustments_owner_invoice_fkey"
            columns: ["organization_id", "owner_invoice_id"]
            isOneToOne: false
            referencedRelation: "owner_invoices"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "expense_customer_adjustments_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "expense_customer_adjustments_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "expense_customer_adjustments_responsibility_fkey"
            columns: ["organization_id", "responsibility_id"]
            isOneToOne: false
            referencedRelation: "ips_expense_responsibilities"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "expense_customer_adjustments_submission_fkey"
            columns: ["organization_id", "submission_id"]
            isOneToOne: true
            referencedRelation: "expense_submissions"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "expense_customer_adjustments_tenant_income_fkey"
            columns: ["organization_id", "tenant_income_item_id"]
            isOneToOne: false
            referencedRelation: "finance_income_items"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "expense_customer_adjustments_tenant_invoice_fkey"
            columns: ["organization_id", "tenant_invoice_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_balances"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "expense_customer_adjustments_tenant_invoice_fkey"
            columns: ["organization_id", "tenant_invoice_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoices"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      expense_legacy_replacements: {
        Row: {
          created_at: string
          created_by: string
          idempotency_key: string
          organization_id: string
          payload_hash: string
          reason: string
          submission_id: string
          transaction_id: string
        }
        Insert: {
          created_at?: string
          created_by: string
          idempotency_key: string
          organization_id: string
          payload_hash: string
          reason: string
          submission_id: string
          transaction_id: string
        }
        Update: {
          created_at?: string
          created_by?: string
          idempotency_key?: string
          organization_id?: string
          payload_hash?: string
          reason?: string
          submission_id?: string
          transaction_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "expense_legacy_replacements_organization_id_submission_id_fkey"
            columns: ["organization_id", "submission_id"]
            isOneToOne: true
            referencedRelation: "expense_submissions"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "expense_legacy_replacements_organization_id_transaction_id_fkey"
            columns: ["organization_id", "transaction_id"]
            isOneToOne: true
            referencedRelation: "expense_transactions"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      expense_submissions: {
        Row: {
          adjusts_submission_id: string | null
          approved_finance_expense_item_id: string | null
          approved_ledger_entry_id: string | null
          approved_payment_allocation_id: string | null
          approved_payment_id: string | null
          approved_responsibility_id: string | null
          audit_actors: Json | null
          created_at: string
          currency: Database["public"]["Enums"]["currency_code"]
          customer_category: string
          customer_total_amount: number | null
          expense_date: string
          id: string
          idempotency_key: string
          internal_cost_amount: number
          internal_markup_amount: number
          organization_id: string
          previously_approved_amount: number | null
          property_id: string
          reconciliation_source_id: string | null
          recorded_total_amount: number | null
          reference: string | null
          request_payload_hash: string
          responsibility: string
          reversal_ledger_entry_id: string | null
          reversal_payment_allocation_id: string | null
          reversal_payment_id: string | null
          reversal_reason: string | null
          reversed_at: string | null
          reversed_by: string | null
          review_reason: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          source_id: string | null
          source_type: string
          status: string
          submitted_at: string
          submitted_by: string
          supporting_document_id: string | null
          tenant_invoice_id: string | null
          unit_id: string | null
          updated_at: string
          vendor_label: string
          vendor_person_id: string | null
        }
        Insert: {
          adjusts_submission_id?: string | null
          approved_finance_expense_item_id?: string | null
          approved_ledger_entry_id?: string | null
          approved_payment_allocation_id?: string | null
          approved_payment_id?: string | null
          approved_responsibility_id?: string | null
          audit_actors?: Json | null
          created_at?: string
          currency?: Database["public"]["Enums"]["currency_code"]
          customer_category: string
          customer_total_amount?: number | null
          expense_date: string
          id?: string
          idempotency_key: string
          internal_cost_amount: number
          internal_markup_amount?: number
          organization_id: string
          previously_approved_amount?: number | null
          property_id: string
          reconciliation_source_id?: string | null
          recorded_total_amount?: number | null
          reference?: string | null
          request_payload_hash: string
          responsibility: string
          reversal_ledger_entry_id?: string | null
          reversal_payment_allocation_id?: string | null
          reversal_payment_id?: string | null
          reversal_reason?: string | null
          reversed_at?: string | null
          reversed_by?: string | null
          review_reason?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          source_id?: string | null
          source_type?: string
          status?: string
          submitted_at?: string
          submitted_by: string
          supporting_document_id?: string | null
          tenant_invoice_id?: string | null
          unit_id?: string | null
          updated_at?: string
          vendor_label: string
          vendor_person_id?: string | null
        }
        Update: {
          adjusts_submission_id?: string | null
          approved_finance_expense_item_id?: string | null
          approved_ledger_entry_id?: string | null
          approved_payment_allocation_id?: string | null
          approved_payment_id?: string | null
          approved_responsibility_id?: string | null
          audit_actors?: Json | null
          created_at?: string
          currency?: Database["public"]["Enums"]["currency_code"]
          customer_category?: string
          customer_total_amount?: number | null
          expense_date?: string
          id?: string
          idempotency_key?: string
          internal_cost_amount?: number
          internal_markup_amount?: number
          organization_id?: string
          previously_approved_amount?: number | null
          property_id?: string
          reconciliation_source_id?: string | null
          recorded_total_amount?: number | null
          reference?: string | null
          request_payload_hash?: string
          responsibility?: string
          reversal_ledger_entry_id?: string | null
          reversal_payment_allocation_id?: string | null
          reversal_payment_id?: string | null
          reversal_reason?: string | null
          reversed_at?: string | null
          reversed_by?: string | null
          review_reason?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          source_id?: string | null
          source_type?: string
          status?: string
          submitted_at?: string
          submitted_by?: string
          supporting_document_id?: string | null
          tenant_invoice_id?: string | null
          unit_id?: string | null
          updated_at?: string
          vendor_label?: string
          vendor_person_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "expense_submissions_adjusts_submission_fkey"
            columns: ["organization_id", "adjusts_submission_id"]
            isOneToOne: false
            referencedRelation: "expense_submissions"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "expense_submissions_document_fkey"
            columns: ["supporting_document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expense_submissions_expense_fkey"
            columns: ["organization_id", "approved_finance_expense_item_id"]
            isOneToOne: false
            referencedRelation: "finance_expense_items"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "expense_submissions_ledger_fkey"
            columns: ["approved_ledger_entry_id"]
            isOneToOne: false
            referencedRelation: "ledger_entries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expense_submissions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expense_submissions_payment_allocation_fkey"
            columns: ["organization_id", "approved_payment_allocation_id"]
            isOneToOne: false
            referencedRelation: "finance_payment_allocations"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "expense_submissions_payment_fkey"
            columns: ["organization_id", "approved_payment_id"]
            isOneToOne: false
            referencedRelation: "finance_payments"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "expense_submissions_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "expense_submissions_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "expense_submissions_reconciliation_source_fkey"
            columns: ["organization_id", "reconciliation_source_id"]
            isOneToOne: false
            referencedRelation: "financial_reconciliation_sources"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "expense_submissions_responsibility_fkey"
            columns: ["organization_id", "approved_responsibility_id"]
            isOneToOne: false
            referencedRelation: "ips_expense_responsibilities"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "expense_submissions_reversal_allocation_fkey"
            columns: ["organization_id", "reversal_payment_allocation_id"]
            isOneToOne: false
            referencedRelation: "finance_payment_allocations"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "expense_submissions_reversal_ledger_fkey"
            columns: ["reversal_ledger_entry_id"]
            isOneToOne: false
            referencedRelation: "ledger_entries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expense_submissions_reversal_payment_fkey"
            columns: ["organization_id", "reversal_payment_id"]
            isOneToOne: false
            referencedRelation: "finance_payments"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "expense_submissions_source_task_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expense_submissions_tenant_invoice_fkey"
            columns: ["organization_id", "tenant_invoice_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_balances"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "expense_submissions_tenant_invoice_fkey"
            columns: ["organization_id", "tenant_invoice_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoices"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "expense_submissions_unit_fkey"
            columns: ["organization_id", "unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "expense_submissions_vendor_fkey"
            columns: ["organization_id", "vendor_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      expense_transaction_lines: {
        Row: {
          category_account_id: string
          created_at: string
          description: string
          id: string
          organization_id: string
          owner_cash_amount: number | null
          sort_order: number
          submission_id: string
          transaction_id: string
        }
        Insert: {
          category_account_id: string
          created_at?: string
          description: string
          id?: string
          organization_id: string
          owner_cash_amount?: number | null
          sort_order: number
          submission_id: string
          transaction_id: string
        }
        Update: {
          category_account_id?: string
          created_at?: string
          description?: string
          id?: string
          organization_id?: string
          owner_cash_amount?: number | null
          sort_order?: number
          submission_id?: string
          transaction_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "expense_transaction_lines_organization_id_category_account_fkey"
            columns: ["organization_id", "category_account_id"]
            isOneToOne: false
            referencedRelation: "finance_accounts"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "expense_transaction_lines_organization_id_submission_id_fkey"
            columns: ["organization_id", "submission_id"]
            isOneToOne: false
            referencedRelation: "expense_submissions"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "expense_transaction_lines_organization_id_transaction_id_fkey"
            columns: ["organization_id", "transaction_id"]
            isOneToOne: false
            referencedRelation: "expense_transactions"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      expense_transaction_scopes: {
        Row: {
          created_at: string
          organization_id: string
          property_id: string
          transaction_id: string
        }
        Insert: {
          created_at?: string
          organization_id: string
          property_id: string
          transaction_id: string
        }
        Update: {
          created_at?: string
          organization_id?: string
          property_id?: string
          transaction_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "expense_transaction_scopes_organization_id_property_id_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "expense_transaction_scopes_organization_id_property_id_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "expense_transaction_scopes_organization_id_transaction_id_fkey"
            columns: ["organization_id", "transaction_id"]
            isOneToOne: false
            referencedRelation: "expense_transactions"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      expense_transactions: {
        Row: {
          audit_actors: Json | null
          cancelled_at: string | null
          cancelled_by: string | null
          created_at: string
          currency: Database["public"]["Enums"]["currency_code"]
          expense_date: string
          external_payee_label: string | null
          id: string
          idempotency_key: string
          organization_id: string
          pay_from_account_id: string
          payee_label: string
          payee_person_id: string | null
          reconciliation_source_id: string
          reference: string | null
          replaced_by: string | null
          replacement_idempotency_key: string | null
          replacement_payload_hash: string | null
          replacement_transaction_id: string | null
          replaces_transaction_id: string | null
          request_payload_hash: string
          responsibility: string
          reversal_idempotency_key: string | null
          reversal_payload_hash: string | null
          reversal_reason: string | null
          reversed_at: string | null
          reversed_by: string | null
          review_idempotency_key: string | null
          review_payload_hash: string | null
          review_reason: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
          submitted_at: string
          submitted_by: string
          supporting_document_id: string | null
          updated_at: string
        }
        Insert: {
          audit_actors?: Json | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          created_at?: string
          currency?: Database["public"]["Enums"]["currency_code"]
          expense_date: string
          external_payee_label?: string | null
          id?: string
          idempotency_key: string
          organization_id: string
          pay_from_account_id: string
          payee_label: string
          payee_person_id?: string | null
          reconciliation_source_id: string
          reference?: string | null
          replaced_by?: string | null
          replacement_idempotency_key?: string | null
          replacement_payload_hash?: string | null
          replacement_transaction_id?: string | null
          replaces_transaction_id?: string | null
          request_payload_hash: string
          responsibility?: string
          reversal_idempotency_key?: string | null
          reversal_payload_hash?: string | null
          reversal_reason?: string | null
          reversed_at?: string | null
          reversed_by?: string | null
          review_idempotency_key?: string | null
          review_payload_hash?: string | null
          review_reason?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          submitted_at?: string
          submitted_by: string
          supporting_document_id?: string | null
          updated_at?: string
        }
        Update: {
          audit_actors?: Json | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          created_at?: string
          currency?: Database["public"]["Enums"]["currency_code"]
          expense_date?: string
          external_payee_label?: string | null
          id?: string
          idempotency_key?: string
          organization_id?: string
          pay_from_account_id?: string
          payee_label?: string
          payee_person_id?: string | null
          reconciliation_source_id?: string
          reference?: string | null
          replaced_by?: string | null
          replacement_idempotency_key?: string | null
          replacement_payload_hash?: string | null
          replacement_transaction_id?: string | null
          replaces_transaction_id?: string | null
          request_payload_hash?: string
          responsibility?: string
          reversal_idempotency_key?: string | null
          reversal_payload_hash?: string | null
          reversal_reason?: string | null
          reversed_at?: string | null
          reversed_by?: string | null
          review_idempotency_key?: string | null
          review_payload_hash?: string | null
          review_reason?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          submitted_at?: string
          submitted_by?: string
          supporting_document_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "expense_transactions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expense_transactions_organization_id_pay_from_account_id_fkey"
            columns: ["organization_id", "pay_from_account_id"]
            isOneToOne: false
            referencedRelation: "finance_accounts"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "expense_transactions_payee_person_id_fkey"
            columns: ["payee_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expense_transactions_reconciliation_source_id_fkey"
            columns: ["reconciliation_source_id"]
            isOneToOne: false
            referencedRelation: "financial_reconciliation_sources"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expense_transactions_replacement_fk"
            columns: ["organization_id", "replacement_transaction_id"]
            isOneToOne: false
            referencedRelation: "expense_transactions"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "expense_transactions_replaces_fk"
            columns: ["organization_id", "replaces_transaction_id"]
            isOneToOne: false
            referencedRelation: "expense_transactions"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "expense_transactions_supporting_document_id_fkey"
            columns: ["supporting_document_id"]
            isOneToOne: true
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
        ]
      }
      fee_payment_date_corrections: {
        Row: {
          amount: number
          audit_actors: Json | null
          created_at: string
          created_by: string
          id: string
          idempotency_key: string
          new_date: string
          old_date: string
          organization_id: string
          original_allocation_id: string
          payload_hash: string
          preview_hash: string
          property_id: string
          reason: string
          replacement_allocation_id: string
          reversal_allocation_id: string
        }
        Insert: {
          amount: number
          audit_actors?: Json | null
          created_at?: string
          created_by: string
          id?: string
          idempotency_key: string
          new_date: string
          old_date: string
          organization_id: string
          original_allocation_id: string
          payload_hash: string
          preview_hash: string
          property_id: string
          reason: string
          replacement_allocation_id: string
          reversal_allocation_id: string
        }
        Update: {
          amount?: number
          audit_actors?: Json | null
          created_at?: string
          created_by?: string
          id?: string
          idempotency_key?: string
          new_date?: string
          old_date?: string
          organization_id?: string
          original_allocation_id?: string
          payload_hash?: string
          preview_hash?: string
          property_id?: string
          reason?: string
          replacement_allocation_id?: string
          reversal_allocation_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "fee_payment_date_corrections_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fee_payment_date_corrections_organization_id_original_allo_fkey"
            columns: ["organization_id", "original_allocation_id"]
            isOneToOne: false
            referencedRelation: "owner_charge_cash_allocations"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "fee_payment_date_corrections_organization_id_property_id_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "fee_payment_date_corrections_organization_id_property_id_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "fee_payment_date_corrections_organization_id_replacement_a_fkey"
            columns: ["organization_id", "replacement_allocation_id"]
            isOneToOne: false
            referencedRelation: "owner_charge_cash_allocations"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "fee_payment_date_corrections_organization_id_reversal_allo_fkey"
            columns: ["organization_id", "reversal_allocation_id"]
            isOneToOne: false
            referencedRelation: "owner_charge_cash_allocations"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      finance_account_category_links: {
        Row: {
          account_id: string
          category_id: string
          organization_id: string
        }
        Insert: {
          account_id: string
          category_id: string
          organization_id: string
        }
        Update: {
          account_id?: string
          category_id?: string
          organization_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "finance_account_category_links_organization_id_account_id_fkey"
            columns: ["organization_id", "account_id"]
            isOneToOne: false
            referencedRelation: "finance_accounts"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "finance_account_category_links_organization_id_category_id_fkey"
            columns: ["organization_id", "category_id"]
            isOneToOne: true
            referencedRelation: "finance_categories"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      finance_account_roles: {
        Row: {
          account_id: string
          organization_id: string
          role_code: string
        }
        Insert: {
          account_id: string
          organization_id: string
          role_code: string
        }
        Update: {
          account_id?: string
          organization_id?: string
          role_code?: string
        }
        Relationships: [
          {
            foreignKeyName: "finance_account_roles_organization_id_account_id_fkey"
            columns: ["organization_id", "account_id"]
            isOneToOne: false
            referencedRelation: "finance_accounts"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "finance_account_roles_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      finance_account_source_links: {
        Row: {
          account_id: string
          organization_id: string
          source_id: string
        }
        Insert: {
          account_id: string
          organization_id: string
          source_id: string
        }
        Update: {
          account_id?: string
          organization_id?: string
          source_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "finance_account_source_links_organization_id_account_id_fkey"
            columns: ["organization_id", "account_id"]
            isOneToOne: true
            referencedRelation: "finance_accounts"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "finance_account_source_links_organization_id_source_id_fkey"
            columns: ["organization_id", "source_id"]
            isOneToOne: true
            referencedRelation: "financial_reconciliation_sources"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      finance_accounts: {
        Row: {
          account_class: string
          account_number: string | null
          account_subtype: string
          archived_at: string | null
          archived_by: string | null
          created_at: string
          created_by: string
          description: string | null
          display_name: string
          id: string
          normalized_name: string | null
          organization_id: string
          parent_account_id: string | null
          property_id: string | null
          system_role: string | null
          updated_at: string
          updated_by: string | null
          use_for_lease_charges: boolean
          use_for_lease_credits: boolean
          use_for_lease_deposits: boolean
        }
        Insert: {
          account_class: string
          account_number?: string | null
          account_subtype: string
          archived_at?: string | null
          archived_by?: string | null
          created_at?: string
          created_by: string
          description?: string | null
          display_name: string
          id?: string
          normalized_name?: string | null
          organization_id: string
          parent_account_id?: string | null
          property_id?: string | null
          system_role?: string | null
          updated_at?: string
          updated_by?: string | null
          use_for_lease_charges?: boolean
          use_for_lease_credits?: boolean
          use_for_lease_deposits?: boolean
        }
        Update: {
          account_class?: string
          account_number?: string | null
          account_subtype?: string
          archived_at?: string | null
          archived_by?: string | null
          created_at?: string
          created_by?: string
          description?: string | null
          display_name?: string
          id?: string
          normalized_name?: string | null
          organization_id?: string
          parent_account_id?: string | null
          property_id?: string | null
          system_role?: string | null
          updated_at?: string
          updated_by?: string | null
          use_for_lease_charges?: boolean
          use_for_lease_credits?: boolean
          use_for_lease_deposits?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "finance_accounts_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_accounts_parent_fkey"
            columns: ["organization_id", "parent_account_id"]
            isOneToOne: false
            referencedRelation: "finance_accounts"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "finance_accounts_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "finance_accounts_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
        ]
      }
      finance_categories: {
        Row: {
          archived_at: string | null
          archived_by: string | null
          code: string
          created_at: string
          created_by: string | null
          display_label: string
          id: string
          is_active: boolean | null
          is_default: boolean
          namespace: string
          normalized_label: string | null
          organization_id: string
          reporting_group: string
          sort_order: number
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          archived_at?: string | null
          archived_by?: string | null
          code: string
          created_at?: string
          created_by?: string | null
          display_label: string
          id?: string
          is_active?: boolean | null
          is_default?: boolean
          namespace: string
          normalized_label?: string | null
          organization_id: string
          reporting_group: string
          sort_order: number
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          archived_at?: string | null
          archived_by?: string | null
          code?: string
          created_at?: string
          created_by?: string | null
          display_label?: string
          id?: string
          is_active?: boolean | null
          is_default?: boolean
          namespace?: string
          normalized_label?: string | null
          organization_id?: string
          reporting_group?: string
          sort_order?: number
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "finance_categories_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      finance_entry_flags: {
        Row: {
          actual_date: string | null
          booked_date: string
          cleared_at: string | null
          cleared_by: string | null
          created_at: string
          created_by: string
          day_unknown: boolean
          id: string
          note: string | null
          organization_id: string
          property_id: string
          source_id: string
          source_type: string
          status: string
          unit_id: string | null
        }
        Insert: {
          actual_date?: string | null
          booked_date: string
          cleared_at?: string | null
          cleared_by?: string | null
          created_at?: string
          created_by: string
          day_unknown?: boolean
          id?: string
          note?: string | null
          organization_id: string
          property_id: string
          source_id: string
          source_type: string
          status?: string
          unit_id?: string | null
        }
        Update: {
          actual_date?: string | null
          booked_date?: string
          cleared_at?: string | null
          cleared_by?: string | null
          created_at?: string
          created_by?: string
          day_unknown?: boolean
          id?: string
          note?: string | null
          organization_id?: string
          property_id?: string
          source_id?: string
          source_type?: string
          status?: string
          unit_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "finance_entry_flags_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_entry_flags_organization_id_property_id_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "finance_entry_flags_organization_id_property_id_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
        ]
      }
      finance_expense_items: {
        Row: {
          amount: number
          archived_at: string | null
          archived_by: string | null
          audit_actors: Json | null
          category: string
          company_loss_amount: number
          created_at: string
          created_by: string | null
          currency: Database["public"]["Enums"]["currency_code"]
          description: string | null
          due_date: string | null
          economic_scope: string
          expense_type: string
          id: string
          invoice_date: string
          ledger_entry_id: string | null
          organization_id: string
          owner_bill_status: string
          owner_reimbursable_amount: number
          owner_reimbursed_amount: number
          paid_date: string | null
          property_id: string
          reference: string | null
          status: string
          task_id: string | null
          unit_id: string | null
          updated_at: string
          updated_by: string | null
          vendor_label: string
          vendor_person_id: string | null
        }
        Insert: {
          amount: number
          archived_at?: string | null
          archived_by?: string | null
          audit_actors?: Json | null
          category: string
          company_loss_amount?: number
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          description?: string | null
          due_date?: string | null
          economic_scope?: string
          expense_type?: string
          id?: string
          invoice_date: string
          ledger_entry_id?: string | null
          organization_id: string
          owner_bill_status?: string
          owner_reimbursable_amount?: number
          owner_reimbursed_amount?: number
          paid_date?: string | null
          property_id: string
          reference?: string | null
          status?: string
          task_id?: string | null
          unit_id?: string | null
          updated_at?: string
          updated_by?: string | null
          vendor_label: string
          vendor_person_id?: string | null
        }
        Update: {
          amount?: number
          archived_at?: string | null
          archived_by?: string | null
          audit_actors?: Json | null
          category?: string
          company_loss_amount?: number
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          description?: string | null
          due_date?: string | null
          economic_scope?: string
          expense_type?: string
          id?: string
          invoice_date?: string
          ledger_entry_id?: string | null
          organization_id?: string
          owner_bill_status?: string
          owner_reimbursable_amount?: number
          owner_reimbursed_amount?: number
          paid_date?: string | null
          property_id?: string
          reference?: string | null
          status?: string
          task_id?: string | null
          unit_id?: string | null
          updated_at?: string
          updated_by?: string | null
          vendor_label?: string
          vendor_person_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "finance_expense_items_ledger_entry_id_fkey"
            columns: ["ledger_entry_id"]
            isOneToOne: true
            referencedRelation: "ledger_entries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_expense_items_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_expense_items_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_expense_items_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["property_id"]
          },
          {
            foreignKeyName: "finance_expense_items_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_expense_items_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_expense_items_vendor_person_id_fkey"
            columns: ["vendor_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["id"]
          },
        ]
      }
      finance_income_items: {
        Row: {
          amount_due: number
          amount_received: number
          archived_at: string | null
          archived_by: string | null
          audit_actors: Json | null
          correction_occurrence_id: string | null
          created_at: string
          created_by: string | null
          currency: Database["public"]["Enums"]["currency_code"]
          description: string | null
          due_date: string
          id: string
          income_type: string
          lease_id: string | null
          ledger_entry_id: string | null
          organization_id: string
          payer_label: string
          payer_person_id: string | null
          property_id: string
          received_date: string | null
          reference: string | null
          rent_billing_period_start: string | null
          status: string
          supersedes_income_item_id: string | null
          unit_id: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          amount_due: number
          amount_received?: number
          archived_at?: string | null
          archived_by?: string | null
          audit_actors?: Json | null
          correction_occurrence_id?: string | null
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          description?: string | null
          due_date: string
          id?: string
          income_type?: string
          lease_id?: string | null
          ledger_entry_id?: string | null
          organization_id: string
          payer_label: string
          payer_person_id?: string | null
          property_id: string
          received_date?: string | null
          reference?: string | null
          rent_billing_period_start?: string | null
          status?: string
          supersedes_income_item_id?: string | null
          unit_id?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          amount_due?: number
          amount_received?: number
          archived_at?: string | null
          archived_by?: string | null
          audit_actors?: Json | null
          correction_occurrence_id?: string | null
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          description?: string | null
          due_date?: string
          id?: string
          income_type?: string
          lease_id?: string | null
          ledger_entry_id?: string | null
          organization_id?: string
          payer_label?: string
          payer_person_id?: string | null
          property_id?: string
          received_date?: string | null
          reference?: string | null
          rent_billing_period_start?: string | null
          status?: string
          supersedes_income_item_id?: string | null
          unit_id?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "finance_income_items_correction_fkey"
            columns: ["organization_id", "correction_occurrence_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_corrections"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "finance_income_items_lease_id_fkey"
            columns: ["lease_id"]
            isOneToOne: false
            referencedRelation: "current_leases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_income_items_lease_id_fkey"
            columns: ["lease_id"]
            isOneToOne: false
            referencedRelation: "leases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_income_items_ledger_entry_id_fkey"
            columns: ["ledger_entry_id"]
            isOneToOne: true
            referencedRelation: "ledger_entries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_income_items_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_income_items_payer_person_fk"
            columns: ["organization_id", "payer_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "finance_income_items_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_income_items_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["property_id"]
          },
          {
            foreignKeyName: "finance_income_items_successor_fkey"
            columns: ["organization_id", "supersedes_income_item_id"]
            isOneToOne: false
            referencedRelation: "finance_income_items"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "finance_income_items_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      finance_payment_allocations: {
        Row: {
          amount: number
          audit_actors: Json | null
          created_at: string
          created_by: string | null
          currency: Database["public"]["Enums"]["currency_code"]
          economic_scope_snapshot: string
          expense_item_id: string
          expense_type_snapshot: string
          id: string
          ledger_entry_id: string | null
          organization_id: string
          paid_date: string
          payment_id: string
          property_id: string
          reconciliation_source_id: string
          reversal_of_allocation_id: string | null
          settlement_contract_version: string
          signed_amount: number
          unit_id: string | null
          vendor_person_id_snapshot: string | null
        }
        Insert: {
          amount: number
          audit_actors?: Json | null
          created_at?: string
          created_by?: string | null
          currency: Database["public"]["Enums"]["currency_code"]
          economic_scope_snapshot: string
          expense_item_id: string
          expense_type_snapshot: string
          id?: string
          ledger_entry_id?: string | null
          organization_id: string
          paid_date: string
          payment_id: string
          property_id: string
          reconciliation_source_id: string
          reversal_of_allocation_id?: string | null
          settlement_contract_version: string
          signed_amount: number
          unit_id?: string | null
          vendor_person_id_snapshot?: string | null
        }
        Update: {
          amount?: number
          audit_actors?: Json | null
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          economic_scope_snapshot?: string
          expense_item_id?: string
          expense_type_snapshot?: string
          id?: string
          ledger_entry_id?: string | null
          organization_id?: string
          paid_date?: string
          payment_id?: string
          property_id?: string
          reconciliation_source_id?: string
          reversal_of_allocation_id?: string | null
          settlement_contract_version?: string
          signed_amount?: number
          unit_id?: string | null
          vendor_person_id_snapshot?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "finance_payment_allocations_expense_item_id_fkey"
            columns: ["expense_item_id"]
            isOneToOne: false
            referencedRelation: "finance_expense_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_payment_allocations_ledger_fkey"
            columns: ["ledger_entry_id"]
            isOneToOne: true
            referencedRelation: "ledger_entries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_payment_allocations_org_expense_item_fkey"
            columns: ["organization_id", "expense_item_id"]
            isOneToOne: false
            referencedRelation: "finance_expense_items"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "finance_payment_allocations_org_payment_fkey"
            columns: ["organization_id", "payment_id"]
            isOneToOne: false
            referencedRelation: "finance_payments"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "finance_payment_allocations_org_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "finance_payment_allocations_org_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "finance_payment_allocations_org_unit_fkey"
            columns: ["organization_id", "unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "finance_payment_allocations_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_payment_allocations_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "finance_payments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_payment_allocations_reconciliation_source_fkey"
            columns: ["organization_id", "reconciliation_source_id"]
            isOneToOne: false
            referencedRelation: "financial_reconciliation_sources"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "finance_payment_allocations_reversal_scope_fkey"
            columns: ["organization_id", "reversal_of_allocation_id"]
            isOneToOne: false
            referencedRelation: "finance_payment_allocations"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "finance_payment_allocations_vendor_fkey"
            columns: ["organization_id", "vendor_person_id_snapshot"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      finance_payments: {
        Row: {
          amount: number
          audit_actors: Json | null
          created_at: string
          created_by: string | null
          currency: Database["public"]["Enums"]["currency_code"]
          id: string
          organization_id: string
          paid_date: string
          payee_label: string
          property_id: string
          reconciliation_source_id: string | null
          reference: string | null
          reversal_of_id: string | null
        }
        Insert: {
          amount: number
          audit_actors?: Json | null
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          id?: string
          organization_id: string
          paid_date: string
          payee_label: string
          property_id: string
          reconciliation_source_id?: string | null
          reference?: string | null
          reversal_of_id?: string | null
        }
        Update: {
          amount?: number
          audit_actors?: Json | null
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          id?: string
          organization_id?: string
          paid_date?: string
          payee_label?: string
          property_id?: string
          reconciliation_source_id?: string | null
          reference?: string | null
          reversal_of_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "finance_payments_org_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "finance_payments_org_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "finance_payments_org_reconciliation_source_fkey"
            columns: ["organization_id", "reconciliation_source_id"]
            isOneToOne: false
            referencedRelation: "financial_reconciliation_sources"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "finance_payments_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_payments_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_payments_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["property_id"]
          },
          {
            foreignKeyName: "finance_payments_reversal_of_id_fkey"
            columns: ["reversal_of_id"]
            isOneToOne: true
            referencedRelation: "finance_payments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_payments_scope_reversal_fkey"
            columns: [
              "organization_id",
              "property_id",
              "currency",
              "reversal_of_id",
            ]
            isOneToOne: false
            referencedRelation: "finance_payments"
            referencedColumns: [
              "organization_id",
              "property_id",
              "currency",
              "id",
            ]
          },
        ]
      }
      finance_receipt_allocations: {
        Row: {
          amount: number
          audit_actors: Json | null
          calculation_material_hash: string | null
          charge_occurrence_id: string | null
          classification_evidence_hash: string | null
          classification_evidence_kind: string | null
          classification_evidence_version: number | null
          committed_at: string | null
          created_at: string
          created_by: string | null
          currency: Database["public"]["Enums"]["currency_code"]
          economic_class: string | null
          external_reference: string | null
          id: string
          income_item_id: string
          income_type_snapshot: string | null
          invoice_header_id: string | null
          invoice_line_id: string | null
          invoice_version_id: string | null
          lease_id: string | null
          lease_term_id_snapshot: string | null
          lease_term_version_snapshot: number | null
          ledger_entry_id: string | null
          obligation_type: string | null
          organization_id: string
          outstanding_balance_after: number | null
          payer_label_snapshot: string | null
          payer_person_id_snapshot: string | null
          property_id: string
          receipt_id: string
          received_date: string
          reconciliation_source_id: string
          relationship_evidence_hash: string | null
          reversal_of_allocation_id: string | null
          settlement_activation_version: number | null
          settlement_basis: string | null
          settlement_contract_version: string
          settlement_sequence: number | null
          signed_amount: number
          source_discriminator: string | null
          unit_id: string | null
        }
        Insert: {
          amount: number
          audit_actors?: Json | null
          calculation_material_hash?: string | null
          charge_occurrence_id?: string | null
          classification_evidence_hash?: string | null
          classification_evidence_kind?: string | null
          classification_evidence_version?: number | null
          committed_at?: string | null
          created_at?: string
          created_by?: string | null
          currency: Database["public"]["Enums"]["currency_code"]
          economic_class?: string | null
          external_reference?: string | null
          id?: string
          income_item_id: string
          income_type_snapshot?: string | null
          invoice_header_id?: string | null
          invoice_line_id?: string | null
          invoice_version_id?: string | null
          lease_id?: string | null
          lease_term_id_snapshot?: string | null
          lease_term_version_snapshot?: number | null
          ledger_entry_id?: string | null
          obligation_type?: string | null
          organization_id: string
          outstanding_balance_after?: number | null
          payer_label_snapshot?: string | null
          payer_person_id_snapshot?: string | null
          property_id: string
          receipt_id: string
          received_date: string
          reconciliation_source_id: string
          relationship_evidence_hash?: string | null
          reversal_of_allocation_id?: string | null
          settlement_activation_version?: number | null
          settlement_basis?: string | null
          settlement_contract_version: string
          settlement_sequence?: number | null
          signed_amount: number
          source_discriminator?: string | null
          unit_id?: string | null
        }
        Update: {
          amount?: number
          audit_actors?: Json | null
          calculation_material_hash?: string | null
          charge_occurrence_id?: string | null
          classification_evidence_hash?: string | null
          classification_evidence_kind?: string | null
          classification_evidence_version?: number | null
          committed_at?: string | null
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          economic_class?: string | null
          external_reference?: string | null
          id?: string
          income_item_id?: string
          income_type_snapshot?: string | null
          invoice_header_id?: string | null
          invoice_line_id?: string | null
          invoice_version_id?: string | null
          lease_id?: string | null
          lease_term_id_snapshot?: string | null
          lease_term_version_snapshot?: number | null
          ledger_entry_id?: string | null
          obligation_type?: string | null
          organization_id?: string
          outstanding_balance_after?: number | null
          payer_label_snapshot?: string | null
          payer_person_id_snapshot?: string | null
          property_id?: string
          receipt_id?: string
          received_date?: string
          reconciliation_source_id?: string
          relationship_evidence_hash?: string | null
          reversal_of_allocation_id?: string | null
          settlement_activation_version?: number | null
          settlement_basis?: string | null
          settlement_contract_version?: string
          settlement_sequence?: number | null
          signed_amount?: number
          source_discriminator?: string | null
          unit_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "finance_receipt_allocations_income_item_id_fkey"
            columns: ["income_item_id"]
            isOneToOne: false
            referencedRelation: "finance_income_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_receipt_allocations_ledger_entry_fkey"
            columns: ["ledger_entry_id"]
            isOneToOne: true
            referencedRelation: "ledger_entries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_receipt_allocations_org_income_item_fkey"
            columns: ["organization_id", "income_item_id"]
            isOneToOne: false
            referencedRelation: "finance_income_items"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "finance_receipt_allocations_org_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "finance_receipt_allocations_org_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "finance_receipt_allocations_org_receipt_fkey"
            columns: ["organization_id", "receipt_id"]
            isOneToOne: false
            referencedRelation: "finance_receipts"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "finance_receipt_allocations_org_reconciliation_source_fkey"
            columns: ["organization_id", "reconciliation_source_id"]
            isOneToOne: false
            referencedRelation: "financial_reconciliation_sources"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "finance_receipt_allocations_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_receipt_allocations_receipt_id_fkey"
            columns: ["receipt_id"]
            isOneToOne: false
            referencedRelation: "finance_receipts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_receipt_allocations_reversal_scope_fkey"
            columns: ["organization_id", "reversal_of_allocation_id"]
            isOneToOne: false
            referencedRelation: "finance_receipt_allocations"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      finance_receipts: {
        Row: {
          amount: number
          audit_actors: Json | null
          created_at: string
          created_by: string | null
          currency: Database["public"]["Enums"]["currency_code"]
          id: string
          organization_id: string
          payer_label: string
          property_id: string
          received_date: string
          reconciliation_source_id: string | null
          reference: string | null
          reversal_of_id: string | null
          settlement_contract_version: string
        }
        Insert: {
          amount: number
          audit_actors?: Json | null
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          id?: string
          organization_id: string
          payer_label: string
          property_id: string
          received_date: string
          reconciliation_source_id?: string | null
          reference?: string | null
          reversal_of_id?: string | null
          settlement_contract_version: string
        }
        Update: {
          amount?: number
          audit_actors?: Json | null
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          id?: string
          organization_id?: string
          payer_label?: string
          property_id?: string
          received_date?: string
          reconciliation_source_id?: string | null
          reference?: string | null
          reversal_of_id?: string | null
          settlement_contract_version?: string
        }
        Relationships: [
          {
            foreignKeyName: "finance_receipts_org_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "finance_receipts_org_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "finance_receipts_org_reconciliation_source_fkey"
            columns: ["organization_id", "reconciliation_source_id"]
            isOneToOne: false
            referencedRelation: "financial_reconciliation_sources"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "finance_receipts_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_receipts_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_receipts_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["property_id"]
          },
          {
            foreignKeyName: "finance_receipts_reversal_of_id_fkey"
            columns: ["reversal_of_id"]
            isOneToOne: true
            referencedRelation: "finance_receipts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_receipts_scope_reversal_fkey"
            columns: [
              "organization_id",
              "property_id",
              "currency",
              "reversal_of_id",
            ]
            isOneToOne: false
            referencedRelation: "finance_receipts"
            referencedColumns: [
              "organization_id",
              "property_id",
              "currency",
              "id",
            ]
          },
        ]
      }
      financial_month_locks: {
        Row: {
          branch_id: string | null
          created_at: string
          id: string
          is_locked: boolean
          locked_at: string
          locked_by: string
          month_start: string
          organization_id: string
          reason: string | null
          unlocked_at: string | null
          unlocked_by: string | null
          updated_at: string
        }
        Insert: {
          branch_id?: string | null
          created_at?: string
          id?: string
          is_locked?: boolean
          locked_at?: string
          locked_by: string
          month_start: string
          organization_id: string
          reason?: string | null
          unlocked_at?: string | null
          unlocked_by?: string | null
          updated_at?: string
        }
        Update: {
          branch_id?: string | null
          created_at?: string
          id?: string
          is_locked?: boolean
          locked_at?: string
          locked_by?: string
          month_start?: string
          organization_id?: string
          reason?: string | null
          unlocked_at?: string | null
          unlocked_by?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "financial_month_locks_organization_branch_fkey"
            columns: ["organization_id", "branch_id"]
            isOneToOne: false
            referencedRelation: "organization_branches"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "financial_month_locks_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      financial_reconciliation_sources: {
        Row: {
          archived_at: string | null
          archived_by: string | null
          code: string
          created_at: string
          created_by: string | null
          currency: Database["public"]["Enums"]["currency_code"]
          display_name: string
          id: string
          masked_reference: string | null
          organization_id: string
          property_id: string | null
          scope_kind: string
          source_kind: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          archived_at?: string | null
          archived_by?: string | null
          code: string
          created_at?: string
          created_by?: string | null
          currency: Database["public"]["Enums"]["currency_code"]
          display_name: string
          id?: string
          masked_reference?: string | null
          organization_id: string
          property_id?: string | null
          scope_kind: string
          source_kind: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          archived_at?: string | null
          archived_by?: string | null
          code?: string
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          display_name?: string
          id?: string
          masked_reference?: string | null
          organization_id?: string
          property_id?: string | null
          scope_kind?: string
          source_kind?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "financial_reconciliation_sources_org_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "financial_reconciliation_sources_org_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "financial_reconciliation_sources_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      historical_rent_settlement_reapplications: {
        Row: {
          correction_occurrence_id: string
          created_at: string
          created_by: string
          credit_amount: number
          id: string
          organization_id: string
          original_allocation_snapshot: Json
          original_amount: number
          original_settlement_id: string
          reapplied_amount: number
          replacement_allocation_snapshot: Json
          replacement_settlement_id: string | null
          reversal_settlement_id: string
          settlement_kind: string
        }
        Insert: {
          correction_occurrence_id: string
          created_at?: string
          created_by: string
          credit_amount: number
          id?: string
          organization_id: string
          original_allocation_snapshot: Json
          original_amount: number
          original_settlement_id: string
          reapplied_amount: number
          replacement_allocation_snapshot: Json
          replacement_settlement_id?: string | null
          reversal_settlement_id: string
          settlement_kind: string
        }
        Update: {
          correction_occurrence_id?: string
          created_at?: string
          created_by?: string
          credit_amount?: number
          id?: string
          organization_id?: string
          original_allocation_snapshot?: Json
          original_amount?: number
          original_settlement_id?: string
          reapplied_amount?: number
          replacement_allocation_snapshot?: Json
          replacement_settlement_id?: string | null
          reversal_settlement_id?: string
          settlement_kind?: string
        }
        Relationships: [
          {
            foreignKeyName: "historical_rent_settlement_reapplications_correction_fkey"
            columns: ["organization_id", "correction_occurrence_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_corrections"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "historical_rent_settlement_reapplications_org_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      import_mappings: {
        Row: {
          created_at: string
          created_by: string | null
          headers: Json
          id: string
          import_type: string
          mapping: Json
          name: string
          organization_id: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          headers?: Json
          id?: string
          import_type: string
          mapping?: Json
          name?: string
          organization_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string | null
          headers?: Json
          id?: string
          import_type?: string
          mapping?: Json
          name?: string
          organization_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "import_mappings_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      import_rows: {
        Row: {
          action_label: string
          created_at: string
          error_message: string | null
          id: string
          import_run_id: string
          issues: Json
          normalized_data: Json
          organization_id: string
          raw_data: Json
          result_action: string | null
          result_lease_id: string | null
          result_lease_occupancy_id: string | null
          result_lease_party_id: string | null
          result_unit_id: string | null
          row_status: string
          source_row_number: number
          updated_at: string
        }
        Insert: {
          action_label: string
          created_at?: string
          error_message?: string | null
          id?: string
          import_run_id: string
          issues?: Json
          normalized_data?: Json
          organization_id: string
          raw_data?: Json
          result_action?: string | null
          result_lease_id?: string | null
          result_lease_occupancy_id?: string | null
          result_lease_party_id?: string | null
          result_unit_id?: string | null
          row_status: string
          source_row_number: number
          updated_at?: string
        }
        Update: {
          action_label?: string
          created_at?: string
          error_message?: string | null
          id?: string
          import_run_id?: string
          issues?: Json
          normalized_data?: Json
          organization_id?: string
          raw_data?: Json
          result_action?: string | null
          result_lease_id?: string | null
          result_lease_occupancy_id?: string | null
          result_lease_party_id?: string | null
          result_unit_id?: string | null
          row_status?: string
          source_row_number?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "import_rows_import_run_id_fkey"
            columns: ["import_run_id"]
            isOneToOne: false
            referencedRelation: "import_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "import_rows_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "import_rows_organization_id_import_run_id_fkey"
            columns: ["organization_id", "import_run_id"]
            isOneToOne: false
            referencedRelation: "import_runs"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "import_rows_result_lease_occupancy_org_fk"
            columns: ["organization_id", "result_lease_occupancy_id"]
            isOneToOne: false
            referencedRelation: "lease_occupancies"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "import_rows_result_lease_org_fk"
            columns: ["organization_id", "result_lease_id"]
            isOneToOne: false
            referencedRelation: "current_leases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "import_rows_result_lease_org_fk"
            columns: ["organization_id", "result_lease_id"]
            isOneToOne: false
            referencedRelation: "leases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "import_rows_result_lease_party_org_fk"
            columns: ["organization_id", "result_lease_party_id"]
            isOneToOne: false
            referencedRelation: "lease_parties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "import_rows_result_unit_id_fkey"
            columns: ["result_unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      import_runs: {
        Row: {
          committed_at: string | null
          created_at: string
          created_by: string | null
          created_count: number
          error_message: string | null
          error_rows: number
          failed_count: number
          financial_generation: number
          headers: Json
          id: string
          import_type: string
          mapping: Json
          organization_id: string
          ready_rows: number
          skipped_count: number
          snapshot_hash: string | null
          source_claim_hash: string | null
          source_file_name: string
          source_file_size: number
          source_mime_type: string | null
          status: string
          total_rows: number
          updated_at: string
          updated_by: string | null
          updated_count: number
          warning_rows: number
        }
        Insert: {
          committed_at?: string | null
          created_at?: string
          created_by?: string | null
          created_count?: number
          error_message?: string | null
          error_rows?: number
          failed_count?: number
          financial_generation?: number
          headers?: Json
          id?: string
          import_type: string
          mapping?: Json
          organization_id: string
          ready_rows?: number
          skipped_count?: number
          snapshot_hash?: string | null
          source_claim_hash?: string | null
          source_file_name: string
          source_file_size?: number
          source_mime_type?: string | null
          status?: string
          total_rows?: number
          updated_at?: string
          updated_by?: string | null
          updated_count?: number
          warning_rows?: number
        }
        Update: {
          committed_at?: string | null
          created_at?: string
          created_by?: string | null
          created_count?: number
          error_message?: string | null
          error_rows?: number
          failed_count?: number
          financial_generation?: number
          headers?: Json
          id?: string
          import_type?: string
          mapping?: Json
          organization_id?: string
          ready_rows?: number
          skipped_count?: number
          snapshot_hash?: string | null
          source_claim_hash?: string | null
          source_file_name?: string
          source_file_size?: number
          source_mime_type?: string | null
          status?: string
          total_rows?: number
          updated_at?: string
          updated_by?: string | null
          updated_count?: number
          warning_rows?: number
        }
        Relationships: [
          {
            foreignKeyName: "import_runs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      ips_cutover_batches: {
        Row: {
          abandoned_at: string | null
          abandoned_by: string | null
          authority_start_date: string
          blocker_count: number
          created_at: string
          data_owner: string
          financial_generation: number
          id: string
          manifest: Json
          manifest_sha256: string
          organization_id: string
          reconciled_at: string | null
          reconciled_by: string | null
          reconciliation_differences: Json
          signoff_reason: string | null
          staged_at: string
          staged_by: string
          status: string
        }
        Insert: {
          abandoned_at?: string | null
          abandoned_by?: string | null
          authority_start_date: string
          blocker_count?: number
          created_at?: string
          data_owner: string
          financial_generation?: number
          id?: string
          manifest: Json
          manifest_sha256: string
          organization_id: string
          reconciled_at?: string | null
          reconciled_by?: string | null
          reconciliation_differences?: Json
          signoff_reason?: string | null
          staged_at?: string
          staged_by: string
          status?: string
        }
        Update: {
          abandoned_at?: string | null
          abandoned_by?: string | null
          authority_start_date?: string
          blocker_count?: number
          created_at?: string
          data_owner?: string
          financial_generation?: number
          id?: string
          manifest?: Json
          manifest_sha256?: string
          organization_id?: string
          reconciled_at?: string | null
          reconciled_by?: string | null
          reconciliation_differences?: Json
          signoff_reason?: string | null
          staged_at?: string
          staged_by?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "ips_cutover_batches_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      ips_cutover_items: {
        Row: {
          batch_id: string
          created_at: string
          id: string
          issue_code: string | null
          issue_detail: Json | null
          item_kind: string
          organization_id: string
          payload: Json
          payload_sha256: string
          source_key: string
          validation_status: string
        }
        Insert: {
          batch_id: string
          created_at?: string
          id?: string
          issue_code?: string | null
          issue_detail?: Json | null
          item_kind: string
          organization_id: string
          payload: Json
          payload_sha256: string
          source_key: string
          validation_status: string
        }
        Update: {
          batch_id?: string
          created_at?: string
          id?: string
          issue_code?: string | null
          issue_detail?: Json | null
          item_kind?: string
          organization_id?: string
          payload?: Json
          payload_sha256?: string
          source_key?: string
          validation_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "ips_cutover_items_batch_fkey"
            columns: ["organization_id", "batch_id"]
            isOneToOne: false
            referencedRelation: "ips_cutover_batches"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "ips_cutover_items_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      ips_cutover_reconciliations: {
        Row: {
          actual_counts: Json
          actual_totals: Json
          batch_id: string
          differences: Json
          expected_counts: Json
          expected_totals: Json
          id: string
          organization_id: string
          reconciled_at: string
          reconciled_by: string
          reconciliation_sha256: string
        }
        Insert: {
          actual_counts?: Json
          actual_totals: Json
          batch_id: string
          differences: Json
          expected_counts?: Json
          expected_totals: Json
          id?: string
          organization_id: string
          reconciled_at?: string
          reconciled_by: string
          reconciliation_sha256: string
        }
        Update: {
          actual_counts?: Json
          actual_totals?: Json
          batch_id?: string
          differences?: Json
          expected_counts?: Json
          expected_totals?: Json
          id?: string
          organization_id?: string
          reconciled_at?: string
          reconciled_by?: string
          reconciliation_sha256?: string
        }
        Relationships: [
          {
            foreignKeyName: "ips_cutover_reconciliations_batch_fkey"
            columns: ["organization_id", "batch_id"]
            isOneToOne: false
            referencedRelation: "ips_cutover_batches"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "ips_cutover_reconciliations_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      ips_cutover_transitions: {
        Row: {
          actor_id: string
          batch_id: string
          from_status: string | null
          id: string
          occurred_at: string
          organization_id: string
          reason: string
          to_status: string
        }
        Insert: {
          actor_id: string
          batch_id: string
          from_status?: string | null
          id?: string
          occurred_at?: string
          organization_id: string
          reason: string
          to_status: string
        }
        Update: {
          actor_id?: string
          batch_id?: string
          from_status?: string | null
          id?: string
          occurred_at?: string
          organization_id?: string
          reason?: string
          to_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "ips_cutover_transitions_batch_fkey"
            columns: ["organization_id", "batch_id"]
            isOneToOne: false
            referencedRelation: "ips_cutover_batches"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "ips_cutover_transitions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      ips_expense_responsibilities: {
        Row: {
          created_at: string
          created_by: string | null
          customer_category: string
          customer_label: string
          customer_total_amount: number
          finance_expense_item_id: string
          held_cash_amount: number
          id: string
          idempotency_key: string
          internal_cost_amount: number
          internal_markup_amount: number
          ips_advance_amount: number
          organization_id: string
          owner_invoice_line_id: string | null
          property_id: string
          responsibility: string
          responsible_person_id: string
          supporting_document_id: string | null
          tenant_invoice_line_id: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          customer_category: string
          customer_label: string
          customer_total_amount: number
          finance_expense_item_id: string
          held_cash_amount?: number
          id?: string
          idempotency_key: string
          internal_cost_amount: number
          internal_markup_amount?: number
          ips_advance_amount?: number
          organization_id: string
          owner_invoice_line_id?: string | null
          property_id: string
          responsibility: string
          responsible_person_id: string
          supporting_document_id?: string | null
          tenant_invoice_line_id?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string | null
          customer_category?: string
          customer_label?: string
          customer_total_amount?: number
          finance_expense_item_id?: string
          held_cash_amount?: number
          id?: string
          idempotency_key?: string
          internal_cost_amount?: number
          internal_markup_amount?: number
          ips_advance_amount?: number
          organization_id?: string
          owner_invoice_line_id?: string | null
          property_id?: string
          responsibility?: string
          responsible_person_id?: string
          supporting_document_id?: string | null
          tenant_invoice_line_id?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ips_expense_responsibilities_expense_fkey"
            columns: ["organization_id", "finance_expense_item_id"]
            isOneToOne: true
            referencedRelation: "finance_expense_items"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "ips_expense_responsibilities_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ips_expense_responsibilities_owner_line_fkey"
            columns: ["organization_id", "owner_invoice_line_id"]
            isOneToOne: false
            referencedRelation: "owner_invoice_lines"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "ips_expense_responsibilities_person_fkey"
            columns: ["organization_id", "responsible_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "ips_expense_responsibilities_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "ips_expense_responsibilities_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "ips_expense_responsibilities_supporting_document_id_fkey"
            columns: ["supporting_document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ips_expense_responsibilities_tenant_line_fkey"
            columns: ["organization_id", "tenant_invoice_line_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_line_balances"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "ips_expense_responsibilities_tenant_line_fkey"
            columns: ["organization_id", "tenant_invoice_line_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_lines"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      lease_activation_schedules: {
        Row: {
          activation_date: string
          cancelled_at: string | null
          created_at: string
          created_by: string | null
          expected_occupancy_id: string
          failure_code: string | null
          failure_message: string | null
          id: string
          idempotency_key: string
          lease_id: string
          organization_id: string
          processed_at: string | null
          status: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          activation_date: string
          cancelled_at?: string | null
          created_at?: string
          created_by?: string | null
          expected_occupancy_id: string
          failure_code?: string | null
          failure_message?: string | null
          id?: string
          idempotency_key: string
          lease_id: string
          organization_id: string
          processed_at?: string | null
          status?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          activation_date?: string
          cancelled_at?: string | null
          created_at?: string
          created_by?: string | null
          expected_occupancy_id?: string
          failure_code?: string | null
          failure_message?: string | null
          id?: string
          idempotency_key?: string
          lease_id?: string
          organization_id?: string
          processed_at?: string | null
          status?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "lease_activation_schedules_lease_fkey"
            columns: ["organization_id", "lease_id"]
            isOneToOne: false
            referencedRelation: "current_leases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "lease_activation_schedules_lease_fkey"
            columns: ["organization_id", "lease_id"]
            isOneToOne: false
            referencedRelation: "leases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "lease_activation_schedules_occupancy_fkey"
            columns: ["organization_id", "expected_occupancy_id"]
            isOneToOne: false
            referencedRelation: "lease_occupancies"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "lease_activation_schedules_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      lease_billing_terms: {
        Row: {
          archived_at: string | null
          archived_by: string | null
          billing_recipient_kind: string | null
          billing_recipient_person_id: string | null
          charge_management_fee_when_active: boolean
          charge_through_lease_end: boolean
          collection_route: string | null
          confirmed_at: string
          confirmed_by: string
          created_at: string
          created_by: string | null
          effective_from: string
          effective_range: unknown
          effective_to: string
          final_period_prorated_amount: number | null
          first_period_prorated_amount: number | null
          full_management_fee_during_proration: boolean
          id: string
          lease_end_proration_rule: string
          lease_id: string
          lease_start_proration_rule: string
          management_fee_mode: string | null
          management_fee_value: number | null
          mid_period_rent_change_rule: string
          organization_id: string
          property_id: string
          renewed_from_billing_term_id: string | null
          rent_calculation_timezone: string
          rule_source: string
          short_month_due_day_rule: string
          superseded_at: string | null
          superseded_by: string | null
          supersedes_billing_term_id: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          archived_at?: string | null
          archived_by?: string | null
          billing_recipient_kind?: string | null
          billing_recipient_person_id?: string | null
          charge_management_fee_when_active?: boolean
          charge_through_lease_end?: boolean
          collection_route?: string | null
          confirmed_at?: string
          confirmed_by: string
          created_at?: string
          created_by?: string | null
          effective_from: string
          effective_range?: unknown
          effective_to: string
          final_period_prorated_amount?: number | null
          first_period_prorated_amount?: number | null
          full_management_fee_during_proration?: boolean
          id?: string
          lease_end_proration_rule?: string
          lease_id: string
          lease_start_proration_rule?: string
          management_fee_mode?: string | null
          management_fee_value?: number | null
          mid_period_rent_change_rule?: string
          organization_id: string
          property_id: string
          renewed_from_billing_term_id?: string | null
          rent_calculation_timezone?: string
          rule_source?: string
          short_month_due_day_rule?: string
          superseded_at?: string | null
          superseded_by?: string | null
          supersedes_billing_term_id?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          archived_at?: string | null
          archived_by?: string | null
          billing_recipient_kind?: string | null
          billing_recipient_person_id?: string | null
          charge_management_fee_when_active?: boolean
          charge_through_lease_end?: boolean
          collection_route?: string | null
          confirmed_at?: string
          confirmed_by?: string
          created_at?: string
          created_by?: string | null
          effective_from?: string
          effective_range?: unknown
          effective_to?: string
          final_period_prorated_amount?: number | null
          first_period_prorated_amount?: number | null
          full_management_fee_during_proration?: boolean
          id?: string
          lease_end_proration_rule?: string
          lease_id?: string
          lease_start_proration_rule?: string
          management_fee_mode?: string | null
          management_fee_value?: number | null
          mid_period_rent_change_rule?: string
          organization_id?: string
          property_id?: string
          renewed_from_billing_term_id?: string | null
          rent_calculation_timezone?: string
          rule_source?: string
          short_month_due_day_rule?: string
          superseded_at?: string | null
          superseded_by?: string | null
          supersedes_billing_term_id?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "lease_billing_terms_billing_recipient_fkey"
            columns: ["organization_id", "billing_recipient_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "lease_billing_terms_lease_fkey"
            columns: ["organization_id", "lease_id"]
            isOneToOne: false
            referencedRelation: "current_leases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "lease_billing_terms_lease_fkey"
            columns: ["organization_id", "lease_id"]
            isOneToOne: false
            referencedRelation: "leases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "lease_billing_terms_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lease_billing_terms_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "lease_billing_terms_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "lease_billing_terms_renewed_from_fkey"
            columns: [
              "organization_id",
              "lease_id",
              "renewed_from_billing_term_id",
            ]
            isOneToOne: false
            referencedRelation: "lease_billing_terms"
            referencedColumns: ["organization_id", "lease_id", "id"]
          },
          {
            foreignKeyName: "lease_billing_terms_supersedes_fkey"
            columns: [
              "organization_id",
              "lease_id",
              "supersedes_billing_term_id",
            ]
            isOneToOne: false
            referencedRelation: "lease_billing_terms"
            referencedColumns: ["organization_id", "lease_id", "id"]
          },
        ]
      }
      lease_deposit_events: {
        Row: {
          amount: number
          audit_actors: Json | null
          created_at: string
          created_by: string | null
          currency: Database["public"]["Enums"]["currency_code"]
          event_date: string
          event_type: string
          id: string
          lease_deposit_id: string
          ledger_entry_id: string | null
          liability_account_id: string | null
          organization_id: string
          property_id: string
          reconciliation_source_id: string | null
          reference: string | null
          reversal_of_id: string | null
        }
        Insert: {
          amount: number
          audit_actors?: Json | null
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          event_date: string
          event_type: string
          id?: string
          lease_deposit_id: string
          ledger_entry_id?: string | null
          liability_account_id?: string | null
          organization_id: string
          property_id: string
          reconciliation_source_id?: string | null
          reference?: string | null
          reversal_of_id?: string | null
        }
        Update: {
          amount?: number
          audit_actors?: Json | null
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          event_date?: string
          event_type?: string
          id?: string
          lease_deposit_id?: string
          ledger_entry_id?: string | null
          liability_account_id?: string | null
          organization_id?: string
          property_id?: string
          reconciliation_source_id?: string | null
          reference?: string | null
          reversal_of_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "lease_deposit_events_lease_deposit_id_fkey"
            columns: ["lease_deposit_id"]
            isOneToOne: false
            referencedRelation: "lease_deposits"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lease_deposit_events_ledger_entry_fkey"
            columns: ["ledger_entry_id"]
            isOneToOne: true
            referencedRelation: "ledger_entries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lease_deposit_events_org_deposit_fkey"
            columns: ["organization_id", "lease_deposit_id"]
            isOneToOne: false
            referencedRelation: "lease_deposits"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "lease_deposit_events_org_liability_account_fkey"
            columns: ["organization_id", "liability_account_id"]
            isOneToOne: false
            referencedRelation: "finance_accounts"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "lease_deposit_events_org_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "lease_deposit_events_org_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "lease_deposit_events_org_reconciliation_source_fkey"
            columns: ["organization_id", "reconciliation_source_id"]
            isOneToOne: false
            referencedRelation: "financial_reconciliation_sources"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "lease_deposit_events_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lease_deposit_events_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lease_deposit_events_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["property_id"]
          },
          {
            foreignKeyName: "lease_deposit_events_reversal_of_id_fkey"
            columns: ["reversal_of_id"]
            isOneToOne: true
            referencedRelation: "lease_deposit_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lease_deposit_events_scope_reversal_fkey"
            columns: [
              "organization_id",
              "property_id",
              "currency",
              "reversal_of_id",
            ]
            isOneToOne: false
            referencedRelation: "lease_deposit_events"
            referencedColumns: [
              "organization_id",
              "property_id",
              "currency",
              "id",
            ]
          },
        ]
      }
      lease_deposits: {
        Row: {
          amount: number
          archived_at: string | null
          archived_by: string | null
          created_at: string
          created_by: string | null
          currency: Database["public"]["Enums"]["currency_code"]
          deposit_type: string
          id: string
          lease_id: string
          notes: string | null
          organization_id: string
          received_on: string | null
          returned_on: string | null
          status: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          amount: number
          archived_at?: string | null
          archived_by?: string | null
          created_at?: string
          created_by?: string | null
          currency: Database["public"]["Enums"]["currency_code"]
          deposit_type?: string
          id?: string
          lease_id: string
          notes?: string | null
          organization_id: string
          received_on?: string | null
          returned_on?: string | null
          status?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          amount?: number
          archived_at?: string | null
          archived_by?: string | null
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          deposit_type?: string
          id?: string
          lease_id?: string
          notes?: string | null
          organization_id?: string
          received_on?: string | null
          returned_on?: string | null
          status?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "lease_deposits_lease_fk"
            columns: ["organization_id", "lease_id"]
            isOneToOne: false
            referencedRelation: "current_leases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "lease_deposits_lease_fk"
            columns: ["organization_id", "lease_id"]
            isOneToOne: false
            referencedRelation: "leases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "lease_deposits_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      lease_lifecycle_events: {
        Row: {
          created_at: string
          created_by: string | null
          effective_date: string
          expected_occupancy_id: string
          from_status: string
          id: string
          idempotency_key: string
          lease_id: string
          occupancy_id: string
          organization_id: string
          reason: string
          scheduled_move_out_date: string | null
          term_id: string | null
          to_status: string
          transition: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          effective_date: string
          expected_occupancy_id: string
          from_status: string
          id?: string
          idempotency_key: string
          lease_id: string
          occupancy_id: string
          organization_id: string
          reason: string
          scheduled_move_out_date?: string | null
          term_id?: string | null
          to_status: string
          transition: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          effective_date?: string
          expected_occupancy_id?: string
          from_status?: string
          id?: string
          idempotency_key?: string
          lease_id?: string
          occupancy_id?: string
          organization_id?: string
          reason?: string
          scheduled_move_out_date?: string | null
          term_id?: string | null
          to_status?: string
          transition?: string
        }
        Relationships: [
          {
            foreignKeyName: "lease_lifecycle_events_expected_occupancy_fk"
            columns: ["expected_occupancy_id"]
            isOneToOne: false
            referencedRelation: "lease_occupancies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lease_lifecycle_events_lease_fk"
            columns: ["organization_id", "lease_id"]
            isOneToOne: false
            referencedRelation: "current_leases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "lease_lifecycle_events_lease_fk"
            columns: ["organization_id", "lease_id"]
            isOneToOne: false
            referencedRelation: "leases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "lease_lifecycle_events_occupancy_fk"
            columns: ["occupancy_id"]
            isOneToOne: false
            referencedRelation: "lease_occupancies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lease_lifecycle_events_term_fk"
            columns: ["term_id"]
            isOneToOne: false
            referencedRelation: "current_leases"
            referencedColumns: ["lease_term_id"]
          },
          {
            foreignKeyName: "lease_lifecycle_events_term_fk"
            columns: ["term_id"]
            isOneToOne: false
            referencedRelation: "lease_terms"
            referencedColumns: ["id"]
          },
        ]
      }
      lease_occupancies: {
        Row: {
          actual_effective_range: unknown
          actual_move_in_confidence: string
          actual_move_in_date: string | null
          actual_move_in_kind: string
          actual_move_out_confidence: string
          actual_move_out_date: string | null
          actual_move_out_kind: string
          archived_at: string | null
          archived_by: string | null
          business_lifecycle: string
          correction_reason: string | null
          correction_request_id: string | null
          created_at: string
          created_by: string | null
          evidence_reason: string
          evidence_recorded_at: string
          evidence_recorded_by: string | null
          evidence_state: string
          id: string
          lease_id: string
          notice_confidence: string
          notice_date: string | null
          notice_kind: string
          organization_id: string
          property_id: string
          protected_occupancy_range: unknown
          record_source: string
          scheduled_effective_range: unknown
          scheduled_move_in_confidence: string
          scheduled_move_in_date: string | null
          scheduled_move_in_kind: string
          scheduled_move_out_confidence: string
          scheduled_move_out_date: string | null
          scheduled_move_out_kind: string
          source_import_row_id: string | null
          status: string
          superseded_by_lease_occupancy_id: string | null
          supersedes_lease_occupancy_id: string | null
          unit_id: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          actual_effective_range?: unknown
          actual_move_in_confidence?: string
          actual_move_in_date?: string | null
          actual_move_in_kind?: string
          actual_move_out_confidence?: string
          actual_move_out_date?: string | null
          actual_move_out_kind?: string
          archived_at?: string | null
          archived_by?: string | null
          business_lifecycle?: string
          correction_reason?: string | null
          correction_request_id?: string | null
          created_at?: string
          created_by?: string | null
          evidence_reason?: string
          evidence_recorded_at?: string
          evidence_recorded_by?: string | null
          evidence_state?: string
          id?: string
          lease_id: string
          notice_confidence?: string
          notice_date?: string | null
          notice_kind?: string
          organization_id: string
          property_id: string
          protected_occupancy_range?: unknown
          record_source?: string
          scheduled_effective_range?: unknown
          scheduled_move_in_confidence?: string
          scheduled_move_in_date?: string | null
          scheduled_move_in_kind?: string
          scheduled_move_out_confidence?: string
          scheduled_move_out_date?: string | null
          scheduled_move_out_kind?: string
          source_import_row_id?: string | null
          status?: string
          superseded_by_lease_occupancy_id?: string | null
          supersedes_lease_occupancy_id?: string | null
          unit_id?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          actual_effective_range?: unknown
          actual_move_in_confidence?: string
          actual_move_in_date?: string | null
          actual_move_in_kind?: string
          actual_move_out_confidence?: string
          actual_move_out_date?: string | null
          actual_move_out_kind?: string
          archived_at?: string | null
          archived_by?: string | null
          business_lifecycle?: string
          correction_reason?: string | null
          correction_request_id?: string | null
          created_at?: string
          created_by?: string | null
          evidence_reason?: string
          evidence_recorded_at?: string
          evidence_recorded_by?: string | null
          evidence_state?: string
          id?: string
          lease_id?: string
          notice_confidence?: string
          notice_date?: string | null
          notice_kind?: string
          organization_id?: string
          property_id?: string
          protected_occupancy_range?: unknown
          record_source?: string
          scheduled_effective_range?: unknown
          scheduled_move_in_confidence?: string
          scheduled_move_in_date?: string | null
          scheduled_move_in_kind?: string
          scheduled_move_out_confidence?: string
          scheduled_move_out_date?: string | null
          scheduled_move_out_kind?: string
          source_import_row_id?: string | null
          status?: string
          superseded_by_lease_occupancy_id?: string | null
          supersedes_lease_occupancy_id?: string | null
          unit_id?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "lease_occupancies_lease_fk"
            columns: ["organization_id", "lease_id"]
            isOneToOne: false
            referencedRelation: "current_leases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "lease_occupancies_lease_fk"
            columns: ["organization_id", "lease_id"]
            isOneToOne: false
            referencedRelation: "leases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "lease_occupancies_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lease_occupancies_property_fk"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "lease_occupancies_property_fk"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "lease_occupancies_source_import_row_fk"
            columns: ["organization_id", "source_import_row_id"]
            isOneToOne: false
            referencedRelation: "import_rows"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "lease_occupancies_superseded_by_fk"
            columns: ["organization_id", "superseded_by_lease_occupancy_id"]
            isOneToOne: false
            referencedRelation: "lease_occupancies"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "lease_occupancies_supersedes_fk"
            columns: ["organization_id", "supersedes_lease_occupancy_id"]
            isOneToOne: false
            referencedRelation: "lease_occupancies"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "lease_occupancies_unit_fk"
            columns: ["organization_id", "unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      lease_occupancy_participants: {
        Row: {
          business_lifecycle: string
          correction_reason: string | null
          correction_request_id: string | null
          created_at: string
          created_by: string | null
          effective_range: unknown
          ended_on: string | null
          ended_on_confidence: string
          ended_on_kind: string
          evidence_reason: string
          evidence_recorded_at: string
          evidence_recorded_by: string | null
          evidence_state: string
          id: string
          lease_occupancy_id: string
          lease_party_id: string
          organization_id: string
          record_source: string
          source_import_row_id: string | null
          started_on: string | null
          started_on_confidence: string
          started_on_kind: string
          superseded_by_participant_id: string | null
          supersedes_participant_id: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          business_lifecycle?: string
          correction_reason?: string | null
          correction_request_id?: string | null
          created_at?: string
          created_by?: string | null
          effective_range?: unknown
          ended_on?: string | null
          ended_on_confidence?: string
          ended_on_kind?: string
          evidence_reason: string
          evidence_recorded_at?: string
          evidence_recorded_by?: string | null
          evidence_state?: string
          id?: string
          lease_occupancy_id: string
          lease_party_id: string
          organization_id: string
          record_source: string
          source_import_row_id?: string | null
          started_on?: string | null
          started_on_confidence?: string
          started_on_kind?: string
          superseded_by_participant_id?: string | null
          supersedes_participant_id?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          business_lifecycle?: string
          correction_reason?: string | null
          correction_request_id?: string | null
          created_at?: string
          created_by?: string | null
          effective_range?: unknown
          ended_on?: string | null
          ended_on_confidence?: string
          ended_on_kind?: string
          evidence_reason?: string
          evidence_recorded_at?: string
          evidence_recorded_by?: string | null
          evidence_state?: string
          id?: string
          lease_occupancy_id?: string
          lease_party_id?: string
          organization_id?: string
          record_source?: string
          source_import_row_id?: string | null
          started_on?: string | null
          started_on_confidence?: string
          started_on_kind?: string
          superseded_by_participant_id?: string | null
          supersedes_participant_id?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "lease_occupancy_participants_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lease_participants_occupancy_fk"
            columns: ["organization_id", "lease_occupancy_id"]
            isOneToOne: false
            referencedRelation: "lease_occupancies"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "lease_participants_party_fk"
            columns: ["organization_id", "lease_party_id"]
            isOneToOne: false
            referencedRelation: "lease_parties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "lease_participants_source_import_row_fk"
            columns: ["organization_id", "source_import_row_id"]
            isOneToOne: false
            referencedRelation: "import_rows"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "lease_participants_superseded_by_fk"
            columns: ["organization_id", "superseded_by_participant_id"]
            isOneToOne: false
            referencedRelation: "lease_occupancy_participants"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "lease_participants_supersedes_fk"
            columns: ["organization_id", "supersedes_participant_id"]
            isOneToOne: false
            referencedRelation: "lease_occupancy_participants"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      lease_parties: {
        Row: {
          archived_at: string | null
          archived_by: string | null
          business_lifecycle: string
          correction_reason: string | null
          correction_request_id: string | null
          created_at: string
          created_by: string | null
          effective_range: unknown
          ended_on: string | null
          ended_on_confidence: string
          ended_on_kind: string
          evidence_reason: string
          evidence_recorded_at: string
          evidence_recorded_by: string | null
          evidence_state: string
          id: string
          is_primary: boolean
          lease_id: string
          organization_id: string
          party_role: string
          person_id: string
          record_source: string
          source_import_row_id: string | null
          started_on: string | null
          started_on_confidence: string
          started_on_kind: string
          superseded_by_lease_party_id: string | null
          supersedes_lease_party_id: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          archived_at?: string | null
          archived_by?: string | null
          business_lifecycle?: string
          correction_reason?: string | null
          correction_request_id?: string | null
          created_at?: string
          created_by?: string | null
          effective_range?: unknown
          ended_on?: string | null
          ended_on_confidence?: string
          ended_on_kind?: string
          evidence_reason?: string
          evidence_recorded_at?: string
          evidence_recorded_by?: string | null
          evidence_state?: string
          id?: string
          is_primary?: boolean
          lease_id: string
          organization_id: string
          party_role: string
          person_id: string
          record_source?: string
          source_import_row_id?: string | null
          started_on?: string | null
          started_on_confidence?: string
          started_on_kind?: string
          superseded_by_lease_party_id?: string | null
          supersedes_lease_party_id?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          archived_at?: string | null
          archived_by?: string | null
          business_lifecycle?: string
          correction_reason?: string | null
          correction_request_id?: string | null
          created_at?: string
          created_by?: string | null
          effective_range?: unknown
          ended_on?: string | null
          ended_on_confidence?: string
          ended_on_kind?: string
          evidence_reason?: string
          evidence_recorded_at?: string
          evidence_recorded_by?: string | null
          evidence_state?: string
          id?: string
          is_primary?: boolean
          lease_id?: string
          organization_id?: string
          party_role?: string
          person_id?: string
          record_source?: string
          source_import_row_id?: string | null
          started_on?: string | null
          started_on_confidence?: string
          started_on_kind?: string
          superseded_by_lease_party_id?: string | null
          supersedes_lease_party_id?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "lease_parties_lease_fk"
            columns: ["organization_id", "lease_id"]
            isOneToOne: false
            referencedRelation: "current_leases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "lease_parties_lease_fk"
            columns: ["organization_id", "lease_id"]
            isOneToOne: false
            referencedRelation: "leases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "lease_parties_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lease_parties_person_fk"
            columns: ["organization_id", "person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "lease_parties_source_import_row_fk"
            columns: ["organization_id", "source_import_row_id"]
            isOneToOne: false
            referencedRelation: "import_rows"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "lease_parties_superseded_by_fk"
            columns: ["organization_id", "superseded_by_lease_party_id"]
            isOneToOne: false
            referencedRelation: "lease_parties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "lease_parties_supersedes_fk"
            columns: ["organization_id", "supersedes_lease_party_id"]
            isOneToOne: false
            referencedRelation: "lease_parties"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      lease_terms: {
        Row: {
          archived_at: string | null
          archived_by: string | null
          authority_kind: string
          confirmed_at: string | null
          confirmed_by: string | null
          created_at: string
          created_by: string | null
          effective_range: unknown
          end_date: string
          id: string
          lease_id: string
          notice_date: string | null
          organization_id: string
          payment_frequency: string
          rent_amount: number
          rent_currency: Database["public"]["Enums"]["currency_code"]
          rent_due_day: number | null
          start_date: string
          status: string
          supersedes_term_id: string | null
          term_sequence: number
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          archived_at?: string | null
          archived_by?: string | null
          authority_kind?: string
          confirmed_at?: string | null
          confirmed_by?: string | null
          created_at?: string
          created_by?: string | null
          effective_range?: unknown
          end_date: string
          id?: string
          lease_id: string
          notice_date?: string | null
          organization_id: string
          payment_frequency?: string
          rent_amount: number
          rent_currency: Database["public"]["Enums"]["currency_code"]
          rent_due_day?: number | null
          start_date: string
          status?: string
          supersedes_term_id?: string | null
          term_sequence: number
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          archived_at?: string | null
          archived_by?: string | null
          authority_kind?: string
          confirmed_at?: string | null
          confirmed_by?: string | null
          created_at?: string
          created_by?: string | null
          effective_range?: unknown
          end_date?: string
          id?: string
          lease_id?: string
          notice_date?: string | null
          organization_id?: string
          payment_frequency?: string
          rent_amount?: number
          rent_currency?: Database["public"]["Enums"]["currency_code"]
          rent_due_day?: number | null
          start_date?: string
          status?: string
          supersedes_term_id?: string | null
          term_sequence?: number
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "lease_terms_lease_fk"
            columns: ["organization_id", "lease_id"]
            isOneToOne: false
            referencedRelation: "current_leases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "lease_terms_lease_fk"
            columns: ["organization_id", "lease_id"]
            isOneToOne: false
            referencedRelation: "leases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "lease_terms_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lease_terms_supersedes_term_fk"
            columns: ["organization_id", "lease_id", "supersedes_term_id"]
            isOneToOne: false
            referencedRelation: "lease_terms"
            referencedColumns: ["organization_id", "lease_id", "id"]
          },
        ]
      }
      leases: {
        Row: {
          archived_at: string | null
          archived_by: string | null
          created_at: string
          created_by: string | null
          deposit_amount: number | null
          deposit_currency: Database["public"]["Enums"]["currency_code"] | null
          id: string
          minimum_management_fee: number | null
          monthly_parking_amount: number | null
          organization_id: string
          primary_tenant_person_id: string
          property_id: string
          status: string
          unit_id: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          archived_at?: string | null
          archived_by?: string | null
          created_at?: string
          created_by?: string | null
          deposit_amount?: number | null
          deposit_currency?: Database["public"]["Enums"]["currency_code"] | null
          id?: string
          minimum_management_fee?: number | null
          monthly_parking_amount?: number | null
          organization_id: string
          primary_tenant_person_id: string
          property_id: string
          status?: string
          unit_id?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          archived_at?: string | null
          archived_by?: string | null
          created_at?: string
          created_by?: string | null
          deposit_amount?: number | null
          deposit_currency?: Database["public"]["Enums"]["currency_code"] | null
          id?: string
          minimum_management_fee?: number | null
          monthly_parking_amount?: number | null
          organization_id?: string
          primary_tenant_person_id?: string
          property_id?: string
          status?: string
          unit_id?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "leases_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leases_primary_tenant_person_fk"
            columns: ["organization_id", "primary_tenant_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "leases_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leases_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["property_id"]
          },
          {
            foreignKeyName: "leases_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      ledger_entries: {
        Row: {
          amount: number
          archived_at: string | null
          archived_by: string | null
          audit_actors: Json | null
          category: string
          created_at: string
          created_by: string | null
          currency: Database["public"]["Enums"]["currency_code"]
          description: string | null
          direction: string
          id: string
          organization_id: string
          property_id: string
          reversal_of_ledger_entry_id: string | null
          source_id: string | null
          source_type: string
          transaction_date: string
          unit_id: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          amount: number
          archived_at?: string | null
          archived_by?: string | null
          audit_actors?: Json | null
          category: string
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          description?: string | null
          direction: string
          id?: string
          organization_id: string
          property_id: string
          reversal_of_ledger_entry_id?: string | null
          source_id?: string | null
          source_type?: string
          transaction_date: string
          unit_id?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          amount?: number
          archived_at?: string | null
          archived_by?: string | null
          audit_actors?: Json | null
          category?: string
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          description?: string | null
          direction?: string
          id?: string
          organization_id?: string
          property_id?: string
          reversal_of_ledger_entry_id?: string | null
          source_id?: string | null
          source_type?: string
          transaction_date?: string
          unit_id?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ledger_entries_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ledger_entries_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ledger_entries_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["property_id"]
          },
          {
            foreignKeyName: "ledger_entries_reversal_of_ledger_entry_fkey"
            columns: ["reversal_of_ledger_entry_id"]
            isOneToOne: false
            referencedRelation: "ledger_entries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ledger_entries_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      maintenance_recurrence_revisions: {
        Row: {
          assignee_person_id: string | null
          category: string
          checklist: Json
          cost_estimate_amount: number | null
          cost_estimate_currency:
            | Database["public"]["Enums"]["currency_code"]
            | null
          created_at: string
          created_by: string
          description: string | null
          effective_from: string
          frequency: string
          id: string
          next_occurrence_at: string
          organization_id: string
          priority: string
          reminder_offset_minutes: number | null
          revision_number: number
          series_id: string
          superseded_at: string | null
          superseded_by: string | null
          timezone: string
          title: string
          vendor_person_id: string | null
        }
        Insert: {
          assignee_person_id?: string | null
          category: string
          checklist?: Json
          cost_estimate_amount?: number | null
          cost_estimate_currency?:
            | Database["public"]["Enums"]["currency_code"]
            | null
          created_at?: string
          created_by: string
          description?: string | null
          effective_from: string
          frequency: string
          id?: string
          next_occurrence_at: string
          organization_id: string
          priority: string
          reminder_offset_minutes?: number | null
          revision_number: number
          series_id: string
          superseded_at?: string | null
          superseded_by?: string | null
          timezone: string
          title: string
          vendor_person_id?: string | null
        }
        Update: {
          assignee_person_id?: string | null
          category?: string
          checklist?: Json
          cost_estimate_amount?: number | null
          cost_estimate_currency?:
            | Database["public"]["Enums"]["currency_code"]
            | null
          created_at?: string
          created_by?: string
          description?: string | null
          effective_from?: string
          frequency?: string
          id?: string
          next_occurrence_at?: string
          organization_id?: string
          priority?: string
          reminder_offset_minutes?: number | null
          revision_number?: number
          series_id?: string
          superseded_at?: string | null
          superseded_by?: string | null
          timezone?: string
          title?: string
          vendor_person_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "maintenance_recurrence_revisions_assignee_person_id_fkey"
            columns: ["assignee_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "maintenance_recurrence_revisions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "maintenance_recurrence_revisions_series_id_fkey"
            columns: ["series_id"]
            isOneToOne: false
            referencedRelation: "maintenance_recurrence_series"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "maintenance_recurrence_revisions_vendor_person_id_fkey"
            columns: ["vendor_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["id"]
          },
        ]
      }
      maintenance_recurrence_series: {
        Row: {
          branch_id: string | null
          created_at: string
          created_by: string
          id: string
          lifecycle: string
          organization_id: string
          property_id: string
          retired_at: string | null
          retired_by: string | null
          unit_id: string | null
        }
        Insert: {
          branch_id?: string | null
          created_at?: string
          created_by: string
          id?: string
          lifecycle?: string
          organization_id: string
          property_id: string
          retired_at?: string | null
          retired_by?: string | null
          unit_id?: string | null
        }
        Update: {
          branch_id?: string | null
          created_at?: string
          created_by?: string
          id?: string
          lifecycle?: string
          organization_id?: string
          property_id?: string
          retired_at?: string | null
          retired_by?: string | null
          unit_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "maintenance_recurrence_series_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "organization_branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "maintenance_recurrence_series_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "maintenance_recurrence_series_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "maintenance_recurrence_series_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["property_id"]
          },
          {
            foreignKeyName: "maintenance_recurrence_series_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      management_fee_occurrences: {
        Row: {
          amount: number
          audit_actors: Json | null
          billing_term_id: string
          correction_occurrence_id: string | null
          created_at: string
          created_by: string | null
          currency: Database["public"]["Enums"]["currency_code"]
          fee_date: string
          fee_mode: string
          fee_value: number
          id: string
          lease_id: string
          organization_id: string
          property_id: string
          reversal_of_id: string | null
          settlement_status: string
          supersedes_occurrence_id: string | null
          tenant_invoice_id: string
        }
        Insert: {
          amount: number
          audit_actors?: Json | null
          billing_term_id: string
          correction_occurrence_id?: string | null
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          fee_date: string
          fee_mode: string
          fee_value: number
          id?: string
          lease_id: string
          organization_id: string
          property_id: string
          reversal_of_id?: string | null
          settlement_status?: string
          supersedes_occurrence_id?: string | null
          tenant_invoice_id: string
        }
        Update: {
          amount?: number
          audit_actors?: Json | null
          billing_term_id?: string
          correction_occurrence_id?: string | null
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          fee_date?: string
          fee_mode?: string
          fee_value?: number
          id?: string
          lease_id?: string
          organization_id?: string
          property_id?: string
          reversal_of_id?: string | null
          settlement_status?: string
          supersedes_occurrence_id?: string | null
          tenant_invoice_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "management_fee_occurrences_billing_term_fkey"
            columns: ["organization_id", "lease_id", "billing_term_id"]
            isOneToOne: false
            referencedRelation: "lease_billing_terms"
            referencedColumns: ["organization_id", "lease_id", "id"]
          },
          {
            foreignKeyName: "management_fee_occurrences_correction_fkey"
            columns: ["organization_id", "correction_occurrence_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_corrections"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "management_fee_occurrences_invoice_fkey"
            columns: ["organization_id", "tenant_invoice_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_balances"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "management_fee_occurrences_invoice_fkey"
            columns: ["organization_id", "tenant_invoice_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoices"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "management_fee_occurrences_lease_fkey"
            columns: ["organization_id", "lease_id"]
            isOneToOne: false
            referencedRelation: "current_leases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "management_fee_occurrences_lease_fkey"
            columns: ["organization_id", "lease_id"]
            isOneToOne: false
            referencedRelation: "leases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "management_fee_occurrences_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "management_fee_occurrences_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "management_fee_occurrences_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "management_fee_occurrences_reversal_fkey"
            columns: ["organization_id", "reversal_of_id"]
            isOneToOne: false
            referencedRelation: "management_fee_occurrences"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "management_fee_occurrences_successor_fkey"
            columns: ["organization_id", "supersedes_occurrence_id"]
            isOneToOne: false
            referencedRelation: "management_fee_occurrences"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      notification_delivery_attempts: {
        Row: {
          attempt_number: number
          attempted_at: string
          error_message: string | null
          id: string
          outbox_id: string
          outcome: string
        }
        Insert: {
          attempt_number: number
          attempted_at?: string
          error_message?: string | null
          id?: string
          outbox_id: string
          outcome: string
        }
        Update: {
          attempt_number?: number
          attempted_at?: string
          error_message?: string | null
          id?: string
          outbox_id?: string
          outcome?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_delivery_attempts_outbox_id_fkey"
            columns: ["outbox_id"]
            isOneToOne: false
            referencedRelation: "notification_outbox"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_outbox: {
        Row: {
          attempt_count: number
          branch_id: string | null
          channel: string
          claimed_at: string | null
          created_at: string
          delivered_at: string | null
          event_key: string
          event_type: string
          id: string
          last_error: string | null
          next_attempt_at: string
          organization_id: string
          payload: Json
          recipient_person_id: string | null
          scheduled_for: string
          status: string
          task_id: string | null
          updated_at: string
        }
        Insert: {
          attempt_count?: number
          branch_id?: string | null
          channel?: string
          claimed_at?: string | null
          created_at?: string
          delivered_at?: string | null
          event_key: string
          event_type: string
          id?: string
          last_error?: string | null
          next_attempt_at: string
          organization_id: string
          payload: Json
          recipient_person_id?: string | null
          scheduled_for: string
          status?: string
          task_id?: string | null
          updated_at?: string
        }
        Update: {
          attempt_count?: number
          branch_id?: string | null
          channel?: string
          claimed_at?: string | null
          created_at?: string
          delivered_at?: string | null
          event_key?: string
          event_type?: string
          id?: string
          last_error?: string | null
          next_attempt_at?: string
          organization_id?: string
          payload?: Json
          recipient_person_id?: string | null
          scheduled_for?: string
          status?: string
          task_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_outbox_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "organization_branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_outbox_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_outbox_recipient_person_id_fkey"
            columns: ["recipient_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_outbox_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      organization_access_transition_manifest_items: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          legacy_role: string
          manifest_id: string
          organization_id: string
          source_id: string
          source_kind: string
          subject_fingerprint: string
          target_branch_id: string
          target_permission_keys: Database["public"]["Enums"]["organization_permission_key"][]
          target_profile_fingerprint: string
          target_role_id: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          legacy_role: string
          manifest_id: string
          organization_id: string
          source_id: string
          source_kind: string
          subject_fingerprint: string
          target_branch_id: string
          target_permission_keys: Database["public"]["Enums"]["organization_permission_key"][]
          target_profile_fingerprint: string
          target_role_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          legacy_role?: string
          manifest_id?: string
          organization_id?: string
          source_id?: string
          source_kind?: string
          subject_fingerprint?: string
          target_branch_id?: string
          target_permission_keys?: Database["public"]["Enums"]["organization_permission_key"][]
          target_profile_fingerprint?: string
          target_role_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "organization_access_transition_manifest_items_branch_fk"
            columns: ["organization_id", "target_branch_id"]
            isOneToOne: false
            referencedRelation: "organization_branches"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "organization_access_transition_manifest_items_manifest_fk"
            columns: ["organization_id", "manifest_id"]
            isOneToOne: false
            referencedRelation: "organization_access_transition_manifests"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "organization_access_transition_manifest_items_role_fk"
            columns: ["organization_id", "target_role_id"]
            isOneToOne: false
            referencedRelation: "organization_roles"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      organization_access_transition_manifests: {
        Row: {
          applied_at: string | null
          applied_by: string | null
          approved_at: string | null
          approved_by: string | null
          baseline_custom_fingerprint: string
          baseline_custom_invitation_count: number
          baseline_custom_membership_count: number
          created_at: string
          created_by: string | null
          expected_legacy_invitation_count: number
          expected_legacy_membership_count: number
          id: string
          manifest_fingerprint: string
          no_unlisted_conversion: boolean
          organization_id: string
          status: string
          updated_at: string
          updated_by: string | null
          version: number
        }
        Insert: {
          applied_at?: string | null
          applied_by?: string | null
          approved_at?: string | null
          approved_by?: string | null
          baseline_custom_fingerprint: string
          baseline_custom_invitation_count?: number
          baseline_custom_membership_count?: number
          created_at?: string
          created_by?: string | null
          expected_legacy_invitation_count: number
          expected_legacy_membership_count: number
          id?: string
          manifest_fingerprint: string
          no_unlisted_conversion?: boolean
          organization_id: string
          status?: string
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Update: {
          applied_at?: string | null
          applied_by?: string | null
          approved_at?: string | null
          approved_by?: string | null
          baseline_custom_fingerprint?: string
          baseline_custom_invitation_count?: number
          baseline_custom_membership_count?: number
          created_at?: string
          created_by?: string | null
          expected_legacy_invitation_count?: number
          expected_legacy_membership_count?: number
          id?: string
          manifest_fingerprint?: string
          no_unlisted_conversion?: boolean
          organization_id?: string
          status?: string
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "organization_access_transition_manifests_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: true
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organization_authorization_states: {
        Row: {
          created_at: string
          created_by: string | null
          ordinary_access_enabled: boolean
          organization_id: string
          transition_manifest_required: boolean
          updated_at: string
          updated_by: string | null
          version: number
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          ordinary_access_enabled?: boolean
          organization_id: string
          transition_manifest_required?: boolean
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Update: {
          created_at?: string
          created_by?: string | null
          ordinary_access_enabled?: boolean
          organization_id?: string
          transition_manifest_required?: boolean
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "organization_authorization_states_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: true
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organization_branches: {
        Row: {
          address: string | null
          archived_at: string | null
          archived_by: string | null
          code: string
          created_at: string
          created_by: string | null
          id: string
          name: string
          organization_id: string
          status: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          address?: string | null
          archived_at?: string | null
          archived_by?: string | null
          code: string
          created_at?: string
          created_by?: string | null
          id?: string
          name: string
          organization_id: string
          status?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          address?: string | null
          archived_at?: string | null
          archived_by?: string | null
          code?: string
          created_at?: string
          created_by?: string | null
          id?: string
          name?: string
          organization_id?: string
          status?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "organization_branches_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organization_invitations: {
        Row: {
          accepted_at: string | null
          auth_user_id: string | null
          branch_id: string | null
          created_at: string
          custom_role_id: string | null
          delivery_error: string | null
          delivery_method: string | null
          email: string
          expires_at: string
          id: string
          invited_at: string
          invited_by: string | null
          last_sent_at: string | null
          organization_id: string
          person_id: string | null
          revoked_at: string | null
          role: string
          status: string
          updated_at: string
        }
        Insert: {
          accepted_at?: string | null
          auth_user_id?: string | null
          branch_id?: string | null
          created_at?: string
          custom_role_id?: string | null
          delivery_error?: string | null
          delivery_method?: string | null
          email: string
          expires_at?: string
          id?: string
          invited_at?: string
          invited_by?: string | null
          last_sent_at?: string | null
          organization_id: string
          person_id?: string | null
          revoked_at?: string | null
          role: string
          status?: string
          updated_at?: string
        }
        Update: {
          accepted_at?: string | null
          auth_user_id?: string | null
          branch_id?: string | null
          created_at?: string
          custom_role_id?: string | null
          delivery_error?: string | null
          delivery_method?: string | null
          email?: string
          expires_at?: string
          id?: string
          invited_at?: string
          invited_by?: string | null
          last_sent_at?: string | null
          organization_id?: string
          person_id?: string | null
          revoked_at?: string | null
          role?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "organization_invitations_branch_organization_fk"
            columns: ["branch_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "organization_branches"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "organization_invitations_custom_role_organization_fk"
            columns: ["organization_id", "custom_role_id"]
            isOneToOne: false
            referencedRelation: "organization_roles"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "organization_invitations_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "organization_invitations_person_organization_fk"
            columns: ["person_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["id", "organization_id"]
          },
        ]
      }
      organization_members: {
        Row: {
          branch_id: string | null
          created_at: string
          custom_role_id: string | null
          id: string
          organization_id: string
          person_id: string | null
          role: string
          user_id: string
        }
        Insert: {
          branch_id?: string | null
          created_at?: string
          custom_role_id?: string | null
          id?: string
          organization_id: string
          person_id?: string | null
          role?: string
          user_id: string
        }
        Update: {
          branch_id?: string | null
          created_at?: string
          custom_role_id?: string | null
          id?: string
          organization_id?: string
          person_id?: string | null
          role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "organization_members_branch_fk"
            columns: ["organization_id", "branch_id"]
            isOneToOne: false
            referencedRelation: "organization_branches"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "organization_members_custom_role_organization_fk"
            columns: ["organization_id", "custom_role_id"]
            isOneToOne: false
            referencedRelation: "organization_roles"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "organization_members_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "organization_members_person_fk"
            columns: ["organization_id", "person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      organization_role_permissions: {
        Row: {
          granted_at: string
          granted_by: string | null
          organization_id: string
          permission_key: Database["public"]["Enums"]["organization_permission_key"]
          role_id: string
        }
        Insert: {
          granted_at?: string
          granted_by?: string | null
          organization_id: string
          permission_key: Database["public"]["Enums"]["organization_permission_key"]
          role_id: string
        }
        Update: {
          granted_at?: string
          granted_by?: string | null
          organization_id?: string
          permission_key?: Database["public"]["Enums"]["organization_permission_key"]
          role_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "organization_role_permissions_role_organization_fk"
            columns: ["organization_id", "role_id"]
            isOneToOne: false
            referencedRelation: "organization_roles"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      organization_roles: {
        Row: {
          archived_at: string | null
          archived_by: string | null
          created_at: string
          created_by: string | null
          id: string
          name: string
          organization_id: string
          status: string
          updated_at: string
          updated_by: string | null
          version: number
        }
        Insert: {
          archived_at?: string | null
          archived_by?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          name: string
          organization_id: string
          status?: string
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Update: {
          archived_at?: string | null
          archived_by?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          name?: string
          organization_id?: string
          status?: string
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "organization_roles_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organization_teams: {
        Row: {
          archived_at: string | null
          archived_by: string | null
          branch_id: string | null
          created_at: string
          created_by: string | null
          id: string
          manager_person_id: string | null
          name: string
          organization_id: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          archived_at?: string | null
          archived_by?: string | null
          branch_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          manager_person_id?: string | null
          name: string
          organization_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          archived_at?: string | null
          archived_by?: string | null
          branch_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          manager_person_id?: string | null
          name?: string
          organization_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "organization_teams_branch_fk"
            columns: ["organization_id", "branch_id"]
            isOneToOne: false
            referencedRelation: "organization_branches"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "organization_teams_manager_person_fk"
            columns: ["organization_id", "manager_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "organization_teams_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organizations: {
        Row: {
          accent_preset: string
          accent_seed: string | null
          created_at: string
          id: string
          khr_per_usd: number
          logo_storage_path: string | null
          name: string
          operational_timezone: string
          preferred_currency: Database["public"]["Enums"]["currency_code"]
          slug: string
          theme_mode: string
          updated_at: string
        }
        Insert: {
          accent_preset?: string
          accent_seed?: string | null
          created_at?: string
          id?: string
          khr_per_usd?: number
          logo_storage_path?: string | null
          name: string
          operational_timezone?: string
          preferred_currency?: Database["public"]["Enums"]["currency_code"]
          slug: string
          theme_mode?: string
          updated_at?: string
        }
        Update: {
          accent_preset?: string
          accent_seed?: string | null
          created_at?: string
          id?: string
          khr_per_usd?: number
          logo_storage_path?: string | null
          name?: string
          operational_timezone?: string
          preferred_currency?: Database["public"]["Enums"]["currency_code"]
          slug?: string
          theme_mode?: string
          updated_at?: string
        }
        Relationships: []
      }
      owner_balance_adjustments: {
        Row: {
          adjustment_date: string
          corrects_id: string | null
          created_at: string
          created_by: string
          currency: Database["public"]["Enums"]["currency_code"]
          id: string
          idempotency_key: string
          organization_id: string
          owner_person_id: string
          payload_hash: string
          property_id: string
          reason: string
          reversal_of_id: string | null
          signed_amount: number
        }
        Insert: {
          adjustment_date: string
          corrects_id?: string | null
          created_at?: string
          created_by: string
          currency: Database["public"]["Enums"]["currency_code"]
          id?: string
          idempotency_key: string
          organization_id: string
          owner_person_id: string
          payload_hash: string
          property_id: string
          reason: string
          reversal_of_id?: string | null
          signed_amount: number
        }
        Update: {
          adjustment_date?: string
          corrects_id?: string | null
          created_at?: string
          created_by?: string
          currency?: Database["public"]["Enums"]["currency_code"]
          id?: string
          idempotency_key?: string
          organization_id?: string
          owner_person_id?: string
          payload_hash?: string
          property_id?: string
          reason?: string
          reversal_of_id?: string | null
          signed_amount?: number
        }
        Relationships: [
          {
            foreignKeyName: "owner_balance_adjustments_corrects_fk"
            columns: ["organization_id", "corrects_id"]
            isOneToOne: false
            referencedRelation: "owner_balance_adjustments"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_balance_adjustments_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "owner_balance_adjustments_owner_fk"
            columns: ["organization_id", "owner_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_balance_adjustments_property_fk"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_balance_adjustments_property_fk"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "owner_balance_adjustments_reversal_fk"
            columns: ["organization_id", "reversal_of_id"]
            isOneToOne: false
            referencedRelation: "owner_balance_adjustments"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      owner_balance_period_components: {
        Row: {
          closing_amount: number
          component: Database["public"]["Enums"]["owner_balance_component"]
          created_at: string
          created_by: string
          id: string
          movement_amount: number
          opening_amount: number
          organization_id: string
          owner_balance_period_id: string
        }
        Insert: {
          closing_amount: number
          component: Database["public"]["Enums"]["owner_balance_component"]
          created_at?: string
          created_by: string
          id?: string
          movement_amount: number
          opening_amount: number
          organization_id: string
          owner_balance_period_id: string
        }
        Update: {
          closing_amount?: number
          component?: Database["public"]["Enums"]["owner_balance_component"]
          created_at?: string
          created_by?: string
          id?: string
          movement_amount?: number
          opening_amount?: number
          organization_id?: string
          owner_balance_period_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "owner_balance_period_components_period_fk"
            columns: ["organization_id", "owner_balance_period_id"]
            isOneToOne: false
            referencedRelation: "owner_balance_periods"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      owner_balance_periods: {
        Row: {
          blocked_reason_code: string | null
          blocked_reason_detail: Json | null
          closed_revision_id: string | null
          currency: Database["public"]["Enums"]["currency_code"]
          generated_at: string
          generated_by: string
          id: string
          input_hash: string
          input_watermark: string
          month_start: string
          organization_id: string
          owner_person_id: string
          property_id: string
          stale_at: string | null
          stale_reason: string | null
          status: string
        }
        Insert: {
          blocked_reason_code?: string | null
          blocked_reason_detail?: Json | null
          closed_revision_id?: string | null
          currency: Database["public"]["Enums"]["currency_code"]
          generated_at: string
          generated_by: string
          id?: string
          input_hash: string
          input_watermark: string
          month_start: string
          organization_id: string
          owner_person_id: string
          property_id: string
          stale_at?: string | null
          stale_reason?: string | null
          status: string
        }
        Update: {
          blocked_reason_code?: string | null
          blocked_reason_detail?: Json | null
          closed_revision_id?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          generated_at?: string
          generated_by?: string
          id?: string
          input_hash?: string
          input_watermark?: string
          month_start?: string
          organization_id?: string
          owner_person_id?: string
          property_id?: string
          stale_at?: string | null
          stale_reason?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "owner_balance_periods_owner_fk"
            columns: ["organization_id", "owner_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_balance_periods_property_fk"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_balance_periods_property_fk"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
        ]
      }
      owner_cash_events: {
        Row: {
          amount: number
          audit_actors: Json | null
          corrects_event_id: string | null
          created_at: string
          created_by: string
          currency: Database["public"]["Enums"]["currency_code"]
          event_date: string
          event_type: string
          id: string
          idempotency_key: string
          organization_id: string
          owner_person_id: string
          payload_hash: string
          property_id: string
          reason: string
          reference: string | null
          reversal_of_id: string | null
          unit_id: string | null
        }
        Insert: {
          amount: number
          audit_actors?: Json | null
          corrects_event_id?: string | null
          created_at?: string
          created_by: string
          currency: Database["public"]["Enums"]["currency_code"]
          event_date: string
          event_type: string
          id?: string
          idempotency_key: string
          organization_id: string
          owner_person_id: string
          payload_hash: string
          property_id: string
          reason: string
          reference?: string | null
          reversal_of_id?: string | null
          unit_id?: string | null
        }
        Update: {
          amount?: number
          audit_actors?: Json | null
          corrects_event_id?: string | null
          created_at?: string
          created_by?: string
          currency?: Database["public"]["Enums"]["currency_code"]
          event_date?: string
          event_type?: string
          id?: string
          idempotency_key?: string
          organization_id?: string
          owner_person_id?: string
          payload_hash?: string
          property_id?: string
          reason?: string
          reference?: string | null
          reversal_of_id?: string | null
          unit_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "owner_cash_events_correction_fk"
            columns: ["organization_id", "corrects_event_id"]
            isOneToOne: false
            referencedRelation: "owner_cash_events"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_cash_events_owner_fk"
            columns: ["organization_id", "owner_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_cash_events_property_fk"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_cash_events_property_fk"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "owner_cash_events_reversal_fk"
            columns: ["organization_id", "reversal_of_id"]
            isOneToOne: false
            referencedRelation: "owner_cash_events"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_cash_events_unit_fk"
            columns: ["organization_id", "unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      owner_cash_source_consumptions: {
        Row: {
          consumed_amount: number
          consumer_movement_id: string
          created_at: string
          created_by: string
          id: string
          organization_id: string
          source_movement_id: string | null
          source_opening_entry_id: string | null
        }
        Insert: {
          consumed_amount: number
          consumer_movement_id: string
          created_at?: string
          created_by: string
          id?: string
          organization_id: string
          source_movement_id?: string | null
          source_opening_entry_id?: string | null
        }
        Update: {
          consumed_amount?: number
          consumer_movement_id?: string
          created_at?: string
          created_by?: string
          id?: string
          organization_id?: string
          source_movement_id?: string | null
          source_opening_entry_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "owner_cash_source_consumptions_consumer_fk"
            columns: ["organization_id", "consumer_movement_id"]
            isOneToOne: false
            referencedRelation: "owner_component_movements"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_cash_source_consumptions_opening_fk"
            columns: ["organization_id", "source_opening_entry_id"]
            isOneToOne: false
            referencedRelation: "owner_opening_balance_entries"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_cash_source_consumptions_opening_fk"
            columns: ["organization_id", "source_opening_entry_id"]
            isOneToOne: false
            referencedRelation: "pilot_owner_opening_activity"
            referencedColumns: ["organization_id", "entry_id"]
          },
          {
            foreignKeyName: "owner_cash_source_consumptions_source_fk"
            columns: ["organization_id", "source_movement_id"]
            isOneToOne: false
            referencedRelation: "owner_component_movements"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      owner_charge_cash_allocations: {
        Row: {
          allocation_date: string
          amount: number
          audit_actors: Json | null
          created_at: string
          created_by: string | null
          id: string
          organization_id: string
          owner_invoice_line_id: string
          property_id: string
          reversal_of_id: string | null
        }
        Insert: {
          allocation_date: string
          amount: number
          audit_actors?: Json | null
          created_at?: string
          created_by?: string | null
          id?: string
          organization_id: string
          owner_invoice_line_id: string
          property_id: string
          reversal_of_id?: string | null
        }
        Update: {
          allocation_date?: string
          amount?: number
          audit_actors?: Json | null
          created_at?: string
          created_by?: string | null
          id?: string
          organization_id?: string
          owner_invoice_line_id?: string
          property_id?: string
          reversal_of_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "owner_charge_cash_allocations_line_fkey"
            columns: ["organization_id", "owner_invoice_line_id"]
            isOneToOne: false
            referencedRelation: "owner_invoice_lines"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_charge_cash_allocations_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "owner_charge_cash_allocations_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_charge_cash_allocations_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "owner_charge_cash_allocations_reversal_fkey"
            columns: ["organization_id", "reversal_of_id"]
            isOneToOne: false
            referencedRelation: "owner_charge_cash_allocations"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      owner_close_corrections: {
        Row: {
          component: Database["public"]["Enums"]["owner_balance_component"]
          created_at: string
          created_by: string
          currency: Database["public"]["Enums"]["currency_code"]
          effective_date: string
          evidence_sha256: string
          id: string
          idempotency_key: string
          month_start: string
          organization_id: string
          owner_close_revision_id: string
          owner_close_series_id: string
          owner_person_id: string
          payload_hash: string
          property_id: string
          reason: string
          signed_amount: number
          source_reference: string
        }
        Insert: {
          component: Database["public"]["Enums"]["owner_balance_component"]
          created_at?: string
          created_by: string
          currency: Database["public"]["Enums"]["currency_code"]
          effective_date: string
          evidence_sha256: string
          id?: string
          idempotency_key: string
          month_start: string
          organization_id: string
          owner_close_revision_id: string
          owner_close_series_id: string
          owner_person_id: string
          payload_hash: string
          property_id: string
          reason: string
          signed_amount: number
          source_reference: string
        }
        Update: {
          component?: Database["public"]["Enums"]["owner_balance_component"]
          created_at?: string
          created_by?: string
          currency?: Database["public"]["Enums"]["currency_code"]
          effective_date?: string
          evidence_sha256?: string
          id?: string
          idempotency_key?: string
          month_start?: string
          organization_id?: string
          owner_close_revision_id?: string
          owner_close_series_id?: string
          owner_person_id?: string
          payload_hash?: string
          property_id?: string
          reason?: string
          signed_amount?: number
          source_reference?: string
        }
        Relationships: [
          {
            foreignKeyName: "owner_close_corrections_owner_fk"
            columns: ["organization_id", "owner_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_close_corrections_property_fk"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_close_corrections_property_fk"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "owner_close_corrections_revision_fk"
            columns: ["organization_id", "owner_close_revision_id"]
            isOneToOne: false
            referencedRelation: "owner_close_revisions"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_close_corrections_series_fk"
            columns: ["organization_id", "owner_close_series_id"]
            isOneToOne: false
            referencedRelation: "owner_close_series"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      owner_close_line_sources: {
        Row: {
          close_line_id: string
          created_at: string
          created_by: string
          id: string
          organization_id: string
          owner_balance_period_component_id: string | null
          owner_close_revision_id: string
          owner_component_movement_id: string | null
          owner_event_owner_allocation_id: string | null
          owner_opening_balance_entry_id: string | null
          source_fingerprint: string
          source_id: string
          source_line_id: string
          source_type: string
        }
        Insert: {
          close_line_id: string
          created_at?: string
          created_by: string
          id?: string
          organization_id: string
          owner_balance_period_component_id?: string | null
          owner_close_revision_id: string
          owner_component_movement_id?: string | null
          owner_event_owner_allocation_id?: string | null
          owner_opening_balance_entry_id?: string | null
          source_fingerprint: string
          source_id: string
          source_line_id: string
          source_type: string
        }
        Update: {
          close_line_id?: string
          created_at?: string
          created_by?: string
          id?: string
          organization_id?: string
          owner_balance_period_component_id?: string | null
          owner_close_revision_id?: string
          owner_component_movement_id?: string | null
          owner_event_owner_allocation_id?: string | null
          owner_opening_balance_entry_id?: string | null
          source_fingerprint?: string
          source_id?: string
          source_line_id?: string
          source_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "owner_close_line_sources_allocation_fk"
            columns: ["organization_id", "owner_event_owner_allocation_id"]
            isOneToOne: false
            referencedRelation: "owner_event_owner_allocations"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_close_line_sources_line_fk"
            columns: ["organization_id", "close_line_id"]
            isOneToOne: false
            referencedRelation: "owner_close_lines"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_close_line_sources_movement_fk"
            columns: ["organization_id", "owner_component_movement_id"]
            isOneToOne: false
            referencedRelation: "owner_component_movements"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_close_line_sources_opening_entry_fk"
            columns: ["organization_id", "owner_opening_balance_entry_id"]
            isOneToOne: false
            referencedRelation: "owner_opening_balance_entries"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_close_line_sources_opening_entry_fk"
            columns: ["organization_id", "owner_opening_balance_entry_id"]
            isOneToOne: false
            referencedRelation: "pilot_owner_opening_activity"
            referencedColumns: ["organization_id", "entry_id"]
          },
          {
            foreignKeyName: "owner_close_line_sources_revision_fk"
            columns: ["organization_id", "owner_close_revision_id"]
            isOneToOne: false
            referencedRelation: "owner_close_revisions"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      owner_close_lines: {
        Row: {
          business_date: string
          component:
            | Database["public"]["Enums"]["owner_balance_component"]
            | null
          created_at: string
          created_by: string
          description: string
          id: string
          line_kind: string
          line_number: number
          organization_id: string
          owner_close_revision_id: string
          signed_amount: number
          source_count: number
        }
        Insert: {
          business_date: string
          component?:
            | Database["public"]["Enums"]["owner_balance_component"]
            | null
          created_at?: string
          created_by: string
          description: string
          id?: string
          line_kind: string
          line_number: number
          organization_id: string
          owner_close_revision_id: string
          signed_amount: number
          source_count: number
        }
        Update: {
          business_date?: string
          component?:
            | Database["public"]["Enums"]["owner_balance_component"]
            | null
          created_at?: string
          created_by?: string
          description?: string
          id?: string
          line_kind?: string
          line_number?: number
          organization_id?: string
          owner_close_revision_id?: string
          signed_amount?: number
          source_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "owner_close_lines_revision_fk"
            columns: ["organization_id", "owner_close_revision_id"]
            isOneToOne: false
            referencedRelation: "owner_close_revisions"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      owner_close_revisions: {
        Row: {
          close_reason: string | null
          closed_at: string | null
          closed_by: string | null
          content_hash: string | null
          currency: Database["public"]["Enums"]["currency_code"]
          financial_generation: number
          id: string
          input_canonical: string | null
          input_hash: string | null
          input_watermark: string | null
          month_start: string
          organization_id: string
          owner_close_series_id: string
          owner_person_id: string
          prepared_at: string
          prepared_by: string
          property_id: string
          reopen_reason: string | null
          revision_number: number
          status: string
          supersedes_revision_id: string | null
        }
        Insert: {
          close_reason?: string | null
          closed_at?: string | null
          closed_by?: string | null
          content_hash?: string | null
          currency: Database["public"]["Enums"]["currency_code"]
          financial_generation?: number
          id?: string
          input_canonical?: string | null
          input_hash?: string | null
          input_watermark?: string | null
          month_start: string
          organization_id: string
          owner_close_series_id: string
          owner_person_id: string
          prepared_at?: string
          prepared_by: string
          property_id: string
          reopen_reason?: string | null
          revision_number: number
          status: string
          supersedes_revision_id?: string | null
        }
        Update: {
          close_reason?: string | null
          closed_at?: string | null
          closed_by?: string | null
          content_hash?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          financial_generation?: number
          id?: string
          input_canonical?: string | null
          input_hash?: string | null
          input_watermark?: string | null
          month_start?: string
          organization_id?: string
          owner_close_series_id?: string
          owner_person_id?: string
          prepared_at?: string
          prepared_by?: string
          property_id?: string
          reopen_reason?: string | null
          revision_number?: number
          status?: string
          supersedes_revision_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "owner_close_revisions_owner_fk"
            columns: ["organization_id", "owner_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_close_revisions_property_fk"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_close_revisions_property_fk"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "owner_close_revisions_series_fk"
            columns: ["organization_id", "owner_close_series_id"]
            isOneToOne: false
            referencedRelation: "owner_close_series"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_close_revisions_supersedes_fk"
            columns: ["organization_id", "supersedes_revision_id"]
            isOneToOne: false
            referencedRelation: "owner_close_revisions"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      owner_close_series: {
        Row: {
          active_revision_id: string | null
          created_at: string
          created_by: string
          currency: Database["public"]["Enums"]["currency_code"]
          current_closed_revision_id: string | null
          id: string
          month_start: string
          organization_id: string
          owner_person_id: string
          property_id: string
          state: string
          state_changed_at: string
          state_changed_by: string
        }
        Insert: {
          active_revision_id?: string | null
          created_at?: string
          created_by: string
          currency: Database["public"]["Enums"]["currency_code"]
          current_closed_revision_id?: string | null
          id?: string
          month_start: string
          organization_id: string
          owner_person_id: string
          property_id: string
          state?: string
          state_changed_at?: string
          state_changed_by: string
        }
        Update: {
          active_revision_id?: string | null
          created_at?: string
          created_by?: string
          currency?: Database["public"]["Enums"]["currency_code"]
          current_closed_revision_id?: string | null
          id?: string
          month_start?: string
          organization_id?: string
          owner_person_id?: string
          property_id?: string
          state?: string
          state_changed_at?: string
          state_changed_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "owner_close_series_active_revision_fk"
            columns: ["organization_id", "active_revision_id"]
            isOneToOne: false
            referencedRelation: "owner_close_revisions"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_close_series_current_closed_revision_fk"
            columns: ["organization_id", "current_closed_revision_id"]
            isOneToOne: false
            referencedRelation: "owner_close_revisions"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_close_series_owner_fk"
            columns: ["organization_id", "owner_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_close_series_property_fk"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_close_series_property_fk"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
        ]
      }
      owner_collection_confirmation_allocations: {
        Row: {
          allocation_order: number
          amount: number
          audit_actors: Json | null
          confirmation_id: string
          confirmed_date: string | null
          created_at: string
          created_by: string | null
          currency: Database["public"]["Enums"]["currency_code"] | null
          id: string
          income_item_id: string
          income_type_snapshot: string | null
          invoice_id: string
          invoice_line_id: string
          lease_id: string | null
          ledger_entry_id: string | null
          organization_id: string
          owner_person_id_snapshot: string | null
          property_id: string | null
          reversal_of_allocation_id: string | null
          settlement_contract_version: string | null
          signed_amount: number | null
          tenant_person_id_snapshot: string | null
          unit_id: string | null
        }
        Insert: {
          allocation_order: number
          amount: number
          audit_actors?: Json | null
          confirmation_id: string
          confirmed_date?: string | null
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"] | null
          id?: string
          income_item_id: string
          income_type_snapshot?: string | null
          invoice_id: string
          invoice_line_id: string
          lease_id?: string | null
          ledger_entry_id?: string | null
          organization_id: string
          owner_person_id_snapshot?: string | null
          property_id?: string | null
          reversal_of_allocation_id?: string | null
          settlement_contract_version?: string | null
          signed_amount?: number | null
          tenant_person_id_snapshot?: string | null
          unit_id?: string | null
        }
        Update: {
          allocation_order?: number
          amount?: number
          audit_actors?: Json | null
          confirmation_id?: string
          confirmed_date?: string | null
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"] | null
          id?: string
          income_item_id?: string
          income_type_snapshot?: string | null
          invoice_id?: string
          invoice_line_id?: string
          lease_id?: string | null
          ledger_entry_id?: string | null
          organization_id?: string
          owner_person_id_snapshot?: string | null
          property_id?: string | null
          reversal_of_allocation_id?: string | null
          settlement_contract_version?: string | null
          signed_amount?: number | null
          tenant_person_id_snapshot?: string | null
          unit_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "owner_collection_allocations_ledger_fkey"
            columns: ["ledger_entry_id"]
            isOneToOne: true
            referencedRelation: "ledger_entries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "owner_collection_allocations_org_lease_fkey"
            columns: ["organization_id", "lease_id"]
            isOneToOne: false
            referencedRelation: "current_leases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_collection_allocations_org_lease_fkey"
            columns: ["organization_id", "lease_id"]
            isOneToOne: false
            referencedRelation: "leases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_collection_allocations_org_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_collection_allocations_org_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "owner_collection_allocations_org_unit_fkey"
            columns: ["organization_id", "unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_collection_allocations_owner_fkey"
            columns: ["organization_id", "owner_person_id_snapshot"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_collection_allocations_reversal_scope_fkey"
            columns: ["organization_id", "reversal_of_allocation_id"]
            isOneToOne: false
            referencedRelation: "owner_collection_confirmation_allocations"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_collection_allocations_tenant_fkey"
            columns: ["organization_id", "tenant_person_id_snapshot"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_collection_confirmation_allocations_confirmation_fkey"
            columns: ["organization_id", "confirmation_id"]
            isOneToOne: false
            referencedRelation: "owner_collection_confirmations"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_collection_confirmation_allocations_income_fkey"
            columns: ["organization_id", "income_item_id"]
            isOneToOne: false
            referencedRelation: "finance_income_items"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_collection_confirmation_allocations_invoice_fkey"
            columns: ["organization_id", "invoice_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_balances"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_collection_confirmation_allocations_invoice_fkey"
            columns: ["organization_id", "invoice_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoices"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_collection_confirmation_allocations_line_fkey"
            columns: ["organization_id", "invoice_line_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_line_balances"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_collection_confirmation_allocations_line_fkey"
            columns: ["organization_id", "invoice_line_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_lines"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_collection_confirmation_allocations_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      owner_collection_confirmations: {
        Row: {
          amount: number
          audit_actors: Json | null
          confirmation_number: string
          confirmed_date: string
          created_at: string
          created_by: string | null
          currency: Database["public"]["Enums"]["currency_code"]
          id: string
          invoice_id: string
          organization_id: string
          owner_person_id: string
          reference: string | null
          reversal_of_id: string | null
          reversal_reason: string | null
        }
        Insert: {
          amount: number
          audit_actors?: Json | null
          confirmation_number: string
          confirmed_date: string
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          id?: string
          invoice_id: string
          organization_id: string
          owner_person_id: string
          reference?: string | null
          reversal_of_id?: string | null
          reversal_reason?: string | null
        }
        Update: {
          amount?: number
          audit_actors?: Json | null
          confirmation_number?: string
          confirmed_date?: string
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          id?: string
          invoice_id?: string
          organization_id?: string
          owner_person_id?: string
          reference?: string | null
          reversal_of_id?: string | null
          reversal_reason?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "owner_collection_confirmations_invoice_fkey"
            columns: ["organization_id", "invoice_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_balances"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_collection_confirmations_invoice_fkey"
            columns: ["organization_id", "invoice_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoices"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_collection_confirmations_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "owner_collection_confirmations_owner_fkey"
            columns: ["organization_id", "owner_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_collection_confirmations_reversal_scope_fkey"
            columns: ["organization_id", "reversal_of_id"]
            isOneToOne: false
            referencedRelation: "owner_collection_confirmations"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      owner_component_movements: {
        Row: {
          component: Database["public"]["Enums"]["owner_balance_component"]
          created_at: string
          created_by: string
          currency: Database["public"]["Enums"]["currency_code"]
          event_date: string
          id: string
          month_start: string
          movement_order: number
          organization_id: string
          owner_event_owner_allocation_id: string
          owner_person_id: string
          property_id: string
          reversal_of_movement_id: string | null
          signed_amount: number
        }
        Insert: {
          component: Database["public"]["Enums"]["owner_balance_component"]
          created_at?: string
          created_by: string
          currency: Database["public"]["Enums"]["currency_code"]
          event_date: string
          id?: string
          month_start: string
          movement_order: number
          organization_id: string
          owner_event_owner_allocation_id: string
          owner_person_id: string
          property_id: string
          reversal_of_movement_id?: string | null
          signed_amount: number
        }
        Update: {
          component?: Database["public"]["Enums"]["owner_balance_component"]
          created_at?: string
          created_by?: string
          currency?: Database["public"]["Enums"]["currency_code"]
          event_date?: string
          id?: string
          month_start?: string
          movement_order?: number
          organization_id?: string
          owner_event_owner_allocation_id?: string
          owner_person_id?: string
          property_id?: string
          reversal_of_movement_id?: string | null
          signed_amount?: number
        }
        Relationships: [
          {
            foreignKeyName: "owner_component_movements_allocation_fk"
            columns: ["organization_id", "owner_event_owner_allocation_id"]
            isOneToOne: false
            referencedRelation: "owner_event_owner_allocations"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_component_movements_owner_fk"
            columns: ["organization_id", "owner_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_component_movements_property_fk"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_component_movements_property_fk"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "owner_component_movements_reversal_fk"
            columns: ["organization_id", "reversal_of_movement_id"]
            isOneToOne: false
            referencedRelation: "owner_component_movements"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      owner_component_transfer_instructions: {
        Row: {
          amount: number
          component: Database["public"]["Enums"]["owner_balance_component"]
          created_at: string
          created_by: string
          currency: Database["public"]["Enums"]["currency_code"]
          effective_date: string
          evidence_reference: string
          evidence_sha256: string
          from_owner_person_id: string
          id: string
          idempotency_key: string
          organization_id: string
          payload_hash: string
          property_id: string
          reason: string
          to_owner_person_id: string
        }
        Insert: {
          amount: number
          component: Database["public"]["Enums"]["owner_balance_component"]
          created_at?: string
          created_by: string
          currency: Database["public"]["Enums"]["currency_code"]
          effective_date: string
          evidence_reference: string
          evidence_sha256: string
          from_owner_person_id: string
          id?: string
          idempotency_key: string
          organization_id: string
          payload_hash: string
          property_id: string
          reason: string
          to_owner_person_id: string
        }
        Update: {
          amount?: number
          component?: Database["public"]["Enums"]["owner_balance_component"]
          created_at?: string
          created_by?: string
          currency?: Database["public"]["Enums"]["currency_code"]
          effective_date?: string
          evidence_reference?: string
          evidence_sha256?: string
          from_owner_person_id?: string
          id?: string
          idempotency_key?: string
          organization_id?: string
          payload_hash?: string
          property_id?: string
          reason?: string
          to_owner_person_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "owner_component_transfer_instructions_from_owner_fk"
            columns: ["organization_id", "from_owner_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_component_transfer_instructions_property_fk"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_component_transfer_instructions_property_fk"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "owner_component_transfer_instructions_to_owner_fk"
            columns: ["organization_id", "to_owner_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      owner_component_transfer_lines: {
        Row: {
          created_at: string
          created_by: string
          id: string
          line_direction: string
          organization_id: string
          owner_person_id: string
          signed_amount: number
          transfer_instruction_id: string
        }
        Insert: {
          created_at?: string
          created_by: string
          id?: string
          line_direction: string
          organization_id: string
          owner_person_id: string
          signed_amount: number
          transfer_instruction_id: string
        }
        Update: {
          created_at?: string
          created_by?: string
          id?: string
          line_direction?: string
          organization_id?: string
          owner_person_id?: string
          signed_amount?: number
          transfer_instruction_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "owner_component_transfer_lines_instruction_fk"
            columns: ["organization_id", "transfer_instruction_id"]
            isOneToOne: false
            referencedRelation: "owner_component_transfer_instructions"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_component_transfer_lines_owner_fk"
            columns: ["organization_id", "owner_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      owner_earlier_payment_answers: {
        Row: {
          answer: string
          answered_at: string
          answered_by: string
          month_start: string
          organization_id: string
          owner_person_id: string
          property_id: string
        }
        Insert: {
          answer: string
          answered_at?: string
          answered_by: string
          month_start: string
          organization_id: string
          owner_person_id: string
          property_id: string
        }
        Update: {
          answer?: string
          answered_at?: string
          answered_by?: string
          month_start?: string
          organization_id?: string
          owner_person_id?: string
          property_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "owner_earlier_payment_answers_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "owner_earlier_payment_answers_organization_id_owner_person_fkey"
            columns: ["organization_id", "owner_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_earlier_payment_answers_organization_id_property_id_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_earlier_payment_answers_organization_id_property_id_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
        ]
      }
      owner_event_allocation_sets: {
        Row: {
          allocation_basis: string
          command_payload_hash: string
          created_at: string
          created_by: string
          currency: Database["public"]["Enums"]["currency_code"]
          event_date: string
          explicit_owner_person_id: string | null
          gross_signed_amount: number
          id: string
          idempotency_key: string
          organization_id: string
          property_id: string
          reversal_of_allocation_set_id: string | null
          source_fingerprint: string
          source_id: string
          source_line_id: string
          source_type: string
        }
        Insert: {
          allocation_basis: string
          command_payload_hash: string
          created_at?: string
          created_by: string
          currency: Database["public"]["Enums"]["currency_code"]
          event_date: string
          explicit_owner_person_id?: string | null
          gross_signed_amount: number
          id?: string
          idempotency_key: string
          organization_id: string
          property_id: string
          reversal_of_allocation_set_id?: string | null
          source_fingerprint: string
          source_id: string
          source_line_id: string
          source_type: string
        }
        Update: {
          allocation_basis?: string
          command_payload_hash?: string
          created_at?: string
          created_by?: string
          currency?: Database["public"]["Enums"]["currency_code"]
          event_date?: string
          explicit_owner_person_id?: string | null
          gross_signed_amount?: number
          id?: string
          idempotency_key?: string
          organization_id?: string
          property_id?: string
          reversal_of_allocation_set_id?: string | null
          source_fingerprint?: string
          source_id?: string
          source_line_id?: string
          source_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "owner_event_allocation_sets_explicit_owner_fk"
            columns: ["organization_id", "explicit_owner_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_event_allocation_sets_property_fk"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_event_allocation_sets_property_fk"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "owner_event_allocation_sets_reversal_fk"
            columns: ["organization_id", "reversal_of_allocation_set_id"]
            isOneToOne: false
            referencedRelation: "owner_event_allocation_sets"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      owner_event_owner_allocations: {
        Row: {
          allocated_gross_signed_amount: number
          allocation_order: number
          allocation_set_id: string
          created_at: string
          created_by: string
          id: string
          organization_id: string
          owner_person_id: string
          ownership_ended_on_snapshot: string | null
          ownership_percent_snapshot: number
          ownership_roster_hash: string
          ownership_started_on_snapshot: string
          property_owner_id: string
        }
        Insert: {
          allocated_gross_signed_amount: number
          allocation_order: number
          allocation_set_id: string
          created_at?: string
          created_by: string
          id?: string
          organization_id: string
          owner_person_id: string
          ownership_ended_on_snapshot?: string | null
          ownership_percent_snapshot: number
          ownership_roster_hash: string
          ownership_started_on_snapshot: string
          property_owner_id: string
        }
        Update: {
          allocated_gross_signed_amount?: number
          allocation_order?: number
          allocation_set_id?: string
          created_at?: string
          created_by?: string
          id?: string
          organization_id?: string
          owner_person_id?: string
          ownership_ended_on_snapshot?: string | null
          ownership_percent_snapshot?: number
          ownership_roster_hash?: string
          ownership_started_on_snapshot?: string
          property_owner_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "owner_event_owner_allocations_owner_fk"
            columns: ["organization_id", "owner_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_event_owner_allocations_property_owner_fk"
            columns: ["organization_id", "property_owner_id"]
            isOneToOne: false
            referencedRelation: "property_owners"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_event_owner_allocations_set_fk"
            columns: ["organization_id", "allocation_set_id"]
            isOneToOne: false
            referencedRelation: "owner_event_allocation_sets"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      owner_invoice_lines: {
        Row: {
          amount: number
          audit_actors: Json | null
          correction_occurrence_id: string | null
          created_at: string
          created_by: string | null
          customer_label: string
          description: string | null
          id: string
          invoice_id: string
          organization_id: string
          property_id: string
          recognized_on: string
          reversal_of_id: string | null
          sort_order: number
          source_id: string
          source_type: string
          supersedes_line_id: string | null
        }
        Insert: {
          amount: number
          audit_actors?: Json | null
          correction_occurrence_id?: string | null
          created_at?: string
          created_by?: string | null
          customer_label: string
          description?: string | null
          id?: string
          invoice_id: string
          organization_id: string
          property_id: string
          recognized_on: string
          reversal_of_id?: string | null
          sort_order: number
          source_id: string
          source_type: string
          supersedes_line_id?: string | null
        }
        Update: {
          amount?: number
          audit_actors?: Json | null
          correction_occurrence_id?: string | null
          created_at?: string
          created_by?: string | null
          customer_label?: string
          description?: string | null
          id?: string
          invoice_id?: string
          organization_id?: string
          property_id?: string
          recognized_on?: string
          reversal_of_id?: string | null
          sort_order?: number
          source_id?: string
          source_type?: string
          supersedes_line_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "owner_invoice_lines_correction_fkey"
            columns: ["organization_id", "correction_occurrence_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_corrections"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_invoice_lines_invoice_fkey"
            columns: ["organization_id", "invoice_id"]
            isOneToOne: false
            referencedRelation: "owner_invoice_balances"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_invoice_lines_invoice_fkey"
            columns: ["organization_id", "invoice_id"]
            isOneToOne: false
            referencedRelation: "owner_invoices"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_invoice_lines_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "owner_invoice_lines_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_invoice_lines_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "owner_invoice_lines_reversal_fkey"
            columns: ["organization_id", "reversal_of_id"]
            isOneToOne: false
            referencedRelation: "owner_invoice_lines"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_invoice_lines_successor_fkey"
            columns: ["organization_id", "supersedes_line_id"]
            isOneToOne: false
            referencedRelation: "owner_invoice_lines"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      owner_invoices: {
        Row: {
          audit_actors: Json | null
          billing_period_start: string
          created_at: string
          created_by: string | null
          currency: Database["public"]["Enums"]["currency_code"]
          due_date: string
          id: string
          idempotency_key: string | null
          invoice_number: string
          issue_date: string
          lifecycle: string
          organization_id: string
          owner_person_id: string
          property_id: string
          voided_at: string | null
          voided_by: string | null
        }
        Insert: {
          audit_actors?: Json | null
          billing_period_start: string
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          due_date: string
          id?: string
          idempotency_key?: string | null
          invoice_number: string
          issue_date: string
          lifecycle?: string
          organization_id: string
          owner_person_id: string
          property_id: string
          voided_at?: string | null
          voided_by?: string | null
        }
        Update: {
          audit_actors?: Json | null
          billing_period_start?: string
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          due_date?: string
          id?: string
          idempotency_key?: string | null
          invoice_number?: string
          issue_date?: string
          lifecycle?: string
          organization_id?: string
          owner_person_id?: string
          property_id?: string
          voided_at?: string | null
          voided_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "owner_invoices_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "owner_invoices_owner_fkey"
            columns: ["organization_id", "owner_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_invoices_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_invoices_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
        ]
      }
      owner_month_statement_lines: {
        Row: {
          amount: number
          carried_forward: boolean
          corrects_source_id: string | null
          deposit_effect: number
          happened_on: string
          id: string
          kind: string
          lease_id: string | null
          note: string | null
          organization_id: string
          owner_effect: number
          payee: string | null
          source_id: string
          source_type: string
          statement_id: string
          typed_at: string | null
          typed_by: string | null
          unit_id: string | null
        }
        Insert: {
          amount: number
          carried_forward: boolean
          corrects_source_id?: string | null
          deposit_effect: number
          happened_on: string
          id?: string
          kind: string
          lease_id?: string | null
          note?: string | null
          organization_id: string
          owner_effect: number
          payee?: string | null
          source_id: string
          source_type: string
          statement_id: string
          typed_at?: string | null
          typed_by?: string | null
          unit_id?: string | null
        }
        Update: {
          amount?: number
          carried_forward?: boolean
          corrects_source_id?: string | null
          deposit_effect?: number
          happened_on?: string
          id?: string
          kind?: string
          lease_id?: string | null
          note?: string | null
          organization_id?: string
          owner_effect?: number
          payee?: string | null
          source_id?: string
          source_type?: string
          statement_id?: string
          typed_at?: string | null
          typed_by?: string | null
          unit_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "owner_month_statement_lines_statement_fk"
            columns: ["organization_id", "statement_id"]
            isOneToOne: false
            referencedRelation: "owner_month_statements"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      owner_month_statements: {
        Row: {
          closing_balance: number
          currency: Database["public"]["Enums"]["currency_code"]
          financial_generation: number
          id: string
          month_start: string
          opening_balance: number
          organization_id: string
          owner_person_id: string
          property_id: string
          published_at: string
          published_by: string
        }
        Insert: {
          closing_balance: number
          currency: Database["public"]["Enums"]["currency_code"]
          financial_generation?: number
          id?: string
          month_start: string
          opening_balance: number
          organization_id: string
          owner_person_id: string
          property_id: string
          published_at?: string
          published_by: string
        }
        Update: {
          closing_balance?: number
          currency?: Database["public"]["Enums"]["currency_code"]
          financial_generation?: number
          id?: string
          month_start?: string
          opening_balance?: number
          organization_id?: string
          owner_person_id?: string
          property_id?: string
          published_at?: string
          published_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "owner_month_statements_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "owner_month_statements_owner_fk"
            columns: ["organization_id", "owner_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_month_statements_property_fk"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_month_statements_property_fk"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
        ]
      }
      owner_opening_balance_entries: {
        Row: {
          component: Database["public"]["Enums"]["owner_balance_component"]
          created_at: string
          created_by: string
          currency: Database["public"]["Enums"]["currency_code"]
          effective_date: string
          entry_kind: string
          id: string
          organization_id: string
          owner_person_id: string
          ownership_percent_snapshot: number
          ownership_roster_hash: string
          property_id: string
          property_owner_id: string
          request_id: string
          reversal_of_entry_id: string | null
          signed_amount: number
        }
        Insert: {
          component: Database["public"]["Enums"]["owner_balance_component"]
          created_at?: string
          created_by: string
          currency: Database["public"]["Enums"]["currency_code"]
          effective_date: string
          entry_kind: string
          id?: string
          organization_id: string
          owner_person_id: string
          ownership_percent_snapshot: number
          ownership_roster_hash: string
          property_id: string
          property_owner_id: string
          request_id: string
          reversal_of_entry_id?: string | null
          signed_amount: number
        }
        Update: {
          component?: Database["public"]["Enums"]["owner_balance_component"]
          created_at?: string
          created_by?: string
          currency?: Database["public"]["Enums"]["currency_code"]
          effective_date?: string
          entry_kind?: string
          id?: string
          organization_id?: string
          owner_person_id?: string
          ownership_percent_snapshot?: number
          ownership_roster_hash?: string
          property_id?: string
          property_owner_id?: string
          request_id?: string
          reversal_of_entry_id?: string | null
          signed_amount?: number
        }
        Relationships: [
          {
            foreignKeyName: "owner_opening_balance_entries_organization_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "owner_opening_balance_entries_owner_person_fkey"
            columns: ["organization_id", "owner_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_opening_balance_entries_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_opening_balance_entries_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "owner_opening_balance_entries_property_owner_fkey"
            columns: [
              "organization_id",
              "property_id",
              "owner_person_id",
              "property_owner_id",
            ]
            isOneToOne: false
            referencedRelation: "property_owners"
            referencedColumns: [
              "organization_id",
              "property_id",
              "person_id",
              "id",
            ]
          },
          {
            foreignKeyName: "owner_opening_balance_entries_request_fkey"
            columns: [
              "organization_id",
              "property_id",
              "owner_person_id",
              "currency",
              "effective_date",
              "component",
              "request_id",
            ]
            isOneToOne: false
            referencedRelation: "owner_opening_balance_requests"
            referencedColumns: [
              "organization_id",
              "property_id",
              "owner_person_id",
              "currency",
              "effective_date",
              "component",
              "id",
            ]
          },
          {
            foreignKeyName: "owner_opening_balance_entries_reversal_target_fkey"
            columns: [
              "organization_id",
              "property_id",
              "owner_person_id",
              "currency",
              "effective_date",
              "component",
              "reversal_of_entry_id",
            ]
            isOneToOne: false
            referencedRelation: "owner_opening_balance_entries"
            referencedColumns: [
              "organization_id",
              "property_id",
              "owner_person_id",
              "currency",
              "effective_date",
              "component",
              "id",
            ]
          },
        ]
      }
      owner_opening_balance_requests: {
        Row: {
          component: Database["public"]["Enums"]["owner_balance_component"]
          correction_of_entry_id: string | null
          created_at: string
          currency: Database["public"]["Enums"]["currency_code"]
          effective_date: string
          evidence_sha256: string
          id: string
          organization_id: string
          owner_person_id: string
          ownership_percent_snapshot: number
          ownership_roster_hash: string
          payload_hash: string
          property_id: string
          property_owner_id: string
          proposed_amount: number
          reason: string
          request_kind: string
          resubmission_of_request_id: string | null
          review_reason: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          source_reference: string | null
          status: string
          submitted_at: string
          submitted_by: string
          supporting_document_id: string | null
        }
        Insert: {
          component: Database["public"]["Enums"]["owner_balance_component"]
          correction_of_entry_id?: string | null
          created_at?: string
          currency: Database["public"]["Enums"]["currency_code"]
          effective_date: string
          evidence_sha256: string
          id?: string
          organization_id: string
          owner_person_id: string
          ownership_percent_snapshot: number
          ownership_roster_hash: string
          payload_hash: string
          property_id: string
          property_owner_id: string
          proposed_amount: number
          reason: string
          request_kind: string
          resubmission_of_request_id?: string | null
          review_reason?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          source_reference?: string | null
          status?: string
          submitted_at?: string
          submitted_by: string
          supporting_document_id?: string | null
        }
        Update: {
          component?: Database["public"]["Enums"]["owner_balance_component"]
          correction_of_entry_id?: string | null
          created_at?: string
          currency?: Database["public"]["Enums"]["currency_code"]
          effective_date?: string
          evidence_sha256?: string
          id?: string
          organization_id?: string
          owner_person_id?: string
          ownership_percent_snapshot?: number
          ownership_roster_hash?: string
          payload_hash?: string
          property_id?: string
          property_owner_id?: string
          proposed_amount?: number
          reason?: string
          request_kind?: string
          resubmission_of_request_id?: string | null
          review_reason?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          source_reference?: string | null
          status?: string
          submitted_at?: string
          submitted_by?: string
          supporting_document_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "owner_opening_balance_requests_correction_target_fkey"
            columns: [
              "organization_id",
              "property_id",
              "owner_person_id",
              "currency",
              "effective_date",
              "component",
              "correction_of_entry_id",
            ]
            isOneToOne: false
            referencedRelation: "owner_opening_balance_entries"
            referencedColumns: [
              "organization_id",
              "property_id",
              "owner_person_id",
              "currency",
              "effective_date",
              "component",
              "id",
            ]
          },
          {
            foreignKeyName: "owner_opening_balance_requests_document_fkey"
            columns: ["supporting_document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "owner_opening_balance_requests_organization_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "owner_opening_balance_requests_owner_person_fkey"
            columns: ["organization_id", "owner_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_opening_balance_requests_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_opening_balance_requests_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "owner_opening_balance_requests_property_owner_fkey"
            columns: [
              "organization_id",
              "property_id",
              "owner_person_id",
              "property_owner_id",
            ]
            isOneToOne: false
            referencedRelation: "property_owners"
            referencedColumns: [
              "organization_id",
              "property_id",
              "person_id",
              "id",
            ]
          },
          {
            foreignKeyName: "owner_opening_balance_requests_resubmission_fkey"
            columns: ["organization_id", "resubmission_of_request_id"]
            isOneToOne: false
            referencedRelation: "owner_opening_balance_requests"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      owner_payment_allocations: {
        Row: {
          allocation_order: number
          amount: number
          audit_actors: Json | null
          created_at: string
          created_by: string | null
          id: string
          organization_id: string
          owner_invoice_id: string
          owner_invoice_line_id: string
          owner_payment_id: string
          reversal_of_allocation_id: string | null
          signed_amount: number
        }
        Insert: {
          allocation_order: number
          amount: number
          audit_actors?: Json | null
          created_at?: string
          created_by?: string | null
          id?: string
          organization_id: string
          owner_invoice_id: string
          owner_invoice_line_id: string
          owner_payment_id: string
          reversal_of_allocation_id?: string | null
          signed_amount: number
        }
        Update: {
          allocation_order?: number
          amount?: number
          audit_actors?: Json | null
          created_at?: string
          created_by?: string | null
          id?: string
          organization_id?: string
          owner_invoice_id?: string
          owner_invoice_line_id?: string
          owner_payment_id?: string
          reversal_of_allocation_id?: string | null
          signed_amount?: number
        }
        Relationships: [
          {
            foreignKeyName: "owner_payment_allocations_invoice_fkey"
            columns: ["organization_id", "owner_invoice_id"]
            isOneToOne: false
            referencedRelation: "owner_invoice_balances"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_payment_allocations_invoice_fkey"
            columns: ["organization_id", "owner_invoice_id"]
            isOneToOne: false
            referencedRelation: "owner_invoices"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_payment_allocations_line_fkey"
            columns: ["organization_id", "owner_invoice_line_id"]
            isOneToOne: false
            referencedRelation: "owner_invoice_lines"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_payment_allocations_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "owner_payment_allocations_payment_fkey"
            columns: ["organization_id", "owner_payment_id"]
            isOneToOne: false
            referencedRelation: "owner_payments"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_payment_allocations_reversal_fk"
            columns: ["organization_id", "reversal_of_allocation_id"]
            isOneToOne: false
            referencedRelation: "owner_payment_allocations"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      owner_payments: {
        Row: {
          amount: number
          audit_actors: Json | null
          command_payload_hash: string | null
          created_at: string
          created_by: string | null
          currency: Database["public"]["Enums"]["currency_code"]
          id: string
          idempotency_key: string
          ledger_entry_id: string | null
          organization_id: string
          owner_invoice_id: string
          owner_person_id: string
          payment_number: string
          property_id: string
          received_date: string
          reference: string | null
          reversal_of_id: string | null
          reversal_reason: string | null
        }
        Insert: {
          amount: number
          audit_actors?: Json | null
          command_payload_hash?: string | null
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          id?: string
          idempotency_key: string
          ledger_entry_id?: string | null
          organization_id: string
          owner_invoice_id: string
          owner_person_id: string
          payment_number: string
          property_id: string
          received_date: string
          reference?: string | null
          reversal_of_id?: string | null
          reversal_reason?: string | null
        }
        Update: {
          amount?: number
          audit_actors?: Json | null
          command_payload_hash?: string | null
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          id?: string
          idempotency_key?: string
          ledger_entry_id?: string | null
          organization_id?: string
          owner_invoice_id?: string
          owner_person_id?: string
          payment_number?: string
          property_id?: string
          received_date?: string
          reference?: string | null
          reversal_of_id?: string | null
          reversal_reason?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "owner_payments_invoice_fkey"
            columns: ["organization_id", "owner_invoice_id"]
            isOneToOne: false
            referencedRelation: "owner_invoice_balances"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_payments_invoice_fkey"
            columns: ["organization_id", "owner_invoice_id"]
            isOneToOne: false
            referencedRelation: "owner_invoices"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_payments_ledger_entry_fkey"
            columns: ["ledger_entry_id"]
            isOneToOne: true
            referencedRelation: "ledger_entries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "owner_payments_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "owner_payments_owner_fkey"
            columns: ["organization_id", "owner_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_payments_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_payments_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "owner_payments_reversal_fk"
            columns: ["organization_id", "reversal_of_id"]
            isOneToOne: false
            referencedRelation: "owner_payments"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      owner_statement_artifacts: {
        Row: {
          content_type: string
          created_at: string
          created_by: string
          financial_generation: number
          format: string
          id: string
          organization_id: string
          publication_id: string
          sha256: string
          size_bytes: number
          storage_object_id: string
          storage_object_version: string
          storage_path: string
        }
        Insert: {
          content_type: string
          created_at?: string
          created_by: string
          financial_generation?: number
          format: string
          id?: string
          organization_id: string
          publication_id: string
          sha256: string
          size_bytes: number
          storage_object_id: string
          storage_object_version: string
          storage_path: string
        }
        Update: {
          content_type?: string
          created_at?: string
          created_by?: string
          financial_generation?: number
          format?: string
          id?: string
          organization_id?: string
          publication_id?: string
          sha256?: string
          size_bytes?: number
          storage_object_id?: string
          storage_object_version?: string
          storage_path?: string
        }
        Relationships: [
          {
            foreignKeyName: "owner_statement_artifacts_publication_fk"
            columns: ["organization_id", "publication_id"]
            isOneToOne: false
            referencedRelation: "owner_statement_publications"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      owner_statement_publications: {
        Row: {
          content_hash: string
          financial_generation: number
          generated_at: string
          generated_by: string
          id: string
          organization_id: string
          owner_close_revision_id: string
          presentation_version: number
          statement_number: string
          supersedes_publication_id: string | null
        }
        Insert: {
          content_hash: string
          financial_generation?: number
          generated_at?: string
          generated_by: string
          id?: string
          organization_id: string
          owner_close_revision_id: string
          presentation_version?: number
          statement_number: string
          supersedes_publication_id?: string | null
        }
        Update: {
          content_hash?: string
          financial_generation?: number
          generated_at?: string
          generated_by?: string
          id?: string
          organization_id?: string
          owner_close_revision_id?: string
          presentation_version?: number
          statement_number?: string
          supersedes_publication_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "owner_statement_publications_revision_fk"
            columns: ["organization_id", "owner_close_revision_id"]
            isOneToOne: false
            referencedRelation: "owner_close_revisions"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_statement_publications_supersedes_fk"
            columns: ["organization_id", "supersedes_publication_id"]
            isOneToOne: false
            referencedRelation: "owner_statement_publications"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      people: {
        Row: {
          archived_at: string | null
          archived_by: string | null
          created_at: string
          created_by: string | null
          display_name: string
          id: string
          legal_name: string | null
          notes: string | null
          organization_id: string
          party_type: string
          primary_email: string | null
          primary_phone: string | null
          tax_identifier: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          archived_at?: string | null
          archived_by?: string | null
          created_at?: string
          created_by?: string | null
          display_name: string
          id?: string
          legal_name?: string | null
          notes?: string | null
          organization_id: string
          party_type?: string
          primary_email?: string | null
          primary_phone?: string | null
          tax_identifier?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          archived_at?: string | null
          archived_by?: string | null
          created_at?: string
          created_by?: string | null
          display_name?: string
          id?: string
          legal_name?: string | null
          notes?: string | null
          organization_id?: string
          party_type?: string
          primary_email?: string | null
          primary_phone?: string | null
          tax_identifier?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "people_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      person_branch_relationships: {
        Row: {
          archived_at: string | null
          archived_by: string | null
          branch_id: string
          created_at: string
          created_by: string | null
          id: string
          organization_id: string
          person_id: string
        }
        Insert: {
          archived_at?: string | null
          archived_by?: string | null
          branch_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          organization_id: string
          person_id: string
        }
        Update: {
          archived_at?: string | null
          archived_by?: string | null
          branch_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          organization_id?: string
          person_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "person_branch_relationships_branch_fk"
            columns: ["organization_id", "branch_id"]
            isOneToOne: false
            referencedRelation: "organization_branches"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "person_branch_relationships_person_fk"
            columns: ["organization_id", "person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      person_contacts: {
        Row: {
          archived_at: string | null
          archived_by: string | null
          contact_name: string | null
          contact_type: string
          created_at: string
          created_by: string | null
          email: string | null
          id: string
          is_primary: boolean
          notes: string | null
          organization_id: string
          person_id: string
          phone: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          archived_at?: string | null
          archived_by?: string | null
          contact_name?: string | null
          contact_type?: string
          created_at?: string
          created_by?: string | null
          email?: string | null
          id?: string
          is_primary?: boolean
          notes?: string | null
          organization_id: string
          person_id: string
          phone?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          archived_at?: string | null
          archived_by?: string | null
          contact_name?: string | null
          contact_type?: string
          created_at?: string
          created_by?: string | null
          email?: string | null
          id?: string
          is_primary?: boolean
          notes?: string | null
          organization_id?: string
          person_id?: string
          phone?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "person_contacts_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "person_contacts_person_fk"
            columns: ["organization_id", "person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      person_roles: {
        Row: {
          archived_at: string | null
          archived_by: string | null
          created_at: string
          created_by: string | null
          id: string
          organization_id: string
          person_id: string
          role: string
          status: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          archived_at?: string | null
          archived_by?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          organization_id: string
          person_id: string
          role: string
          status?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          archived_at?: string | null
          archived_by?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          organization_id?: string
          person_id?: string
          role?: string
          status?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "person_roles_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "person_roles_person_fk"
            columns: ["organization_id", "person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      person_travel_documents: {
        Row: {
          created_at: string
          created_by: string | null
          organization_id: string
          passport_expiry_date: string | null
          passport_number: string | null
          person_id: string
          updated_at: string
          updated_by: string | null
          visa_expiry_date: string | null
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          organization_id: string
          passport_expiry_date?: string | null
          passport_number?: string | null
          person_id: string
          updated_at?: string
          updated_by?: string | null
          visa_expiry_date?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string | null
          organization_id?: string
          passport_expiry_date?: string | null
          passport_number?: string | null
          person_id?: string
          updated_at?: string
          updated_by?: string | null
          visa_expiry_date?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "person_travel_documents_person_fk"
            columns: ["organization_id", "person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      petty_cash_accounts: {
        Row: {
          account_number: string
          archived_at: string | null
          archived_by: string | null
          created_at: string
          created_by: string | null
          currency: Database["public"]["Enums"]["currency_code"]
          custodian_person_id: string | null
          float_amount: number
          id: string
          name: string
          organization_id: string
          status: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          account_number: string
          archived_at?: string | null
          archived_by?: string | null
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          custodian_person_id?: string | null
          float_amount?: number
          id?: string
          name: string
          organization_id: string
          status?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          account_number?: string
          archived_at?: string | null
          archived_by?: string | null
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          custodian_person_id?: string | null
          float_amount?: number
          id?: string
          name?: string
          organization_id?: string
          status?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "petty_cash_accounts_custodian_person_id_fkey"
            columns: ["custodian_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "petty_cash_accounts_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      petty_cash_entries: {
        Row: {
          account_id: string
          archived_at: string | null
          archived_by: string | null
          category: string
          clear_date: string | null
          company_loss_amount: number
          counterparty_person_id: string | null
          created_at: string
          created_by: string | null
          currency: Database["public"]["Enums"]["currency_code"]
          description: string
          economic_scope: string
          entry_kind: string
          id: string
          in_amount: number
          invoice_date: string
          ledger_entry_id: string | null
          organization_id: string
          out_amount: number
          owner_bill_status: string
          owner_reimbursable_amount: number
          owner_reimbursed_amount: number
          period_id: string
          property_id: string | null
          receipt_reference: string | null
          reconciliation_source_id: string | null
          remark: string | null
          status: string
          supplier: string | null
          unit_id: string | null
          updated_at: string
          updated_by: string | null
          void_reason: string | null
          voided_at: string | null
          voided_by: string | null
        }
        Insert: {
          account_id: string
          archived_at?: string | null
          archived_by?: string | null
          category: string
          clear_date?: string | null
          company_loss_amount?: number
          counterparty_person_id?: string | null
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          description: string
          economic_scope?: string
          entry_kind?: string
          id?: string
          in_amount?: number
          invoice_date: string
          ledger_entry_id?: string | null
          organization_id: string
          out_amount?: number
          owner_bill_status?: string
          owner_reimbursable_amount?: number
          owner_reimbursed_amount?: number
          period_id: string
          property_id?: string | null
          receipt_reference?: string | null
          reconciliation_source_id?: string | null
          remark?: string | null
          status?: string
          supplier?: string | null
          unit_id?: string | null
          updated_at?: string
          updated_by?: string | null
          void_reason?: string | null
          voided_at?: string | null
          voided_by?: string | null
        }
        Update: {
          account_id?: string
          archived_at?: string | null
          archived_by?: string | null
          category?: string
          clear_date?: string | null
          company_loss_amount?: number
          counterparty_person_id?: string | null
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          description?: string
          economic_scope?: string
          entry_kind?: string
          id?: string
          in_amount?: number
          invoice_date?: string
          ledger_entry_id?: string | null
          organization_id?: string
          out_amount?: number
          owner_bill_status?: string
          owner_reimbursable_amount?: number
          owner_reimbursed_amount?: number
          period_id?: string
          property_id?: string | null
          receipt_reference?: string | null
          reconciliation_source_id?: string | null
          remark?: string | null
          status?: string
          supplier?: string | null
          unit_id?: string | null
          updated_at?: string
          updated_by?: string | null
          void_reason?: string | null
          voided_at?: string | null
          voided_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "petty_cash_entries_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "petty_cash_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "petty_cash_entries_counterparty_person_id_fkey"
            columns: ["counterparty_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "petty_cash_entries_ledger_entry_id_fkey"
            columns: ["ledger_entry_id"]
            isOneToOne: true
            referencedRelation: "ledger_entries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "petty_cash_entries_org_reconciliation_source_fkey"
            columns: ["organization_id", "reconciliation_source_id"]
            isOneToOne: false
            referencedRelation: "financial_reconciliation_sources"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "petty_cash_entries_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "petty_cash_entries_period_id_fkey"
            columns: ["period_id"]
            isOneToOne: false
            referencedRelation: "petty_cash_periods"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "petty_cash_entries_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "petty_cash_entries_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["property_id"]
          },
          {
            foreignKeyName: "petty_cash_entries_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      petty_cash_periods: {
        Row: {
          account_id: string
          advance_amount: number
          counted_cash_amount: number | null
          created_at: string
          created_by: string | null
          id: string
          notes: string | null
          opening_balance_amount: number
          organization_id: string
          period_start: string
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          account_id: string
          advance_amount?: number
          counted_cash_amount?: number | null
          created_at?: string
          created_by?: string | null
          id?: string
          notes?: string | null
          opening_balance_amount?: number
          organization_id: string
          period_start: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          account_id?: string
          advance_amount?: number
          counted_cash_amount?: number | null
          created_at?: string
          created_by?: string | null
          id?: string
          notes?: string | null
          opening_balance_amount?: number
          organization_id?: string
          period_start?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "petty_cash_periods_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "petty_cash_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "petty_cash_periods_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      properties: {
        Row: {
          acquisition_date: string | null
          address: string | null
          archived_at: string | null
          archived_by: string | null
          branch_id: string | null
          code: string
          created_at: string
          created_by: string | null
          edit_version: string
          id: string
          name: string
          notes: string | null
          organization_id: string
          owner: string | null
          property_type: string
          registered_date: string | null
          rental_structure: string
          status: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          acquisition_date?: string | null
          address?: string | null
          archived_at?: string | null
          archived_by?: string | null
          branch_id?: string | null
          code: string
          created_at?: string
          created_by?: string | null
          edit_version?: string
          id?: string
          name: string
          notes?: string | null
          organization_id: string
          owner?: string | null
          property_type: string
          registered_date?: string | null
          rental_structure?: string
          status?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          acquisition_date?: string | null
          address?: string | null
          archived_at?: string | null
          archived_by?: string | null
          branch_id?: string | null
          code?: string
          created_at?: string
          created_by?: string | null
          edit_version?: string
          id?: string
          name?: string
          notes?: string | null
          organization_id?: string
          owner?: string | null
          property_type?: string
          registered_date?: string | null
          rental_structure?: string
          status?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "properties_branch_organization_fk"
            columns: ["organization_id", "branch_id"]
            isOneToOne: false
            referencedRelation: "organization_branches"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "properties_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      property_owners: {
        Row: {
          archived_at: string | null
          archived_by: string | null
          created_at: string
          created_by: string | null
          effective_range: unknown
          ended_on: string | null
          id: string
          is_primary: boolean
          organization_id: string
          ownership_label: string | null
          ownership_percent: number | null
          person_id: string
          property_id: string
          started_on: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          archived_at?: string | null
          archived_by?: string | null
          created_at?: string
          created_by?: string | null
          effective_range?: unknown
          ended_on?: string | null
          id?: string
          is_primary?: boolean
          organization_id: string
          ownership_label?: string | null
          ownership_percent?: number | null
          person_id: string
          property_id: string
          started_on?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          archived_at?: string | null
          archived_by?: string | null
          created_at?: string
          created_by?: string | null
          effective_range?: unknown
          ended_on?: string | null
          id?: string
          is_primary?: boolean
          organization_id?: string
          ownership_label?: string | null
          ownership_percent?: number | null
          person_id?: string
          property_id?: string
          started_on?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "property_owners_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "property_owners_person_fk"
            columns: ["organization_id", "person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "property_owners_property_fk"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "property_owners_property_fk"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
        ]
      }
      property_withdrawals: {
        Row: {
          amount: number
          audit_actors: Json | null
          command_payload_hash: string | null
          created_at: string
          created_by: string | null
          currency: Database["public"]["Enums"]["currency_code"]
          id: string
          idempotency_key: string
          ledger_entry_id: string | null
          organization_id: string
          owner_person_id: string
          property_id: string
          reference: string | null
          reversal_of_id: string | null
          reversal_reason: string | null
          withdrawal_date: string
        }
        Insert: {
          amount: number
          audit_actors?: Json | null
          command_payload_hash?: string | null
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          id?: string
          idempotency_key: string
          ledger_entry_id?: string | null
          organization_id: string
          owner_person_id: string
          property_id: string
          reference?: string | null
          reversal_of_id?: string | null
          reversal_reason?: string | null
          withdrawal_date: string
        }
        Update: {
          amount?: number
          audit_actors?: Json | null
          command_payload_hash?: string | null
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          id?: string
          idempotency_key?: string
          ledger_entry_id?: string | null
          organization_id?: string
          owner_person_id?: string
          property_id?: string
          reference?: string | null
          reversal_of_id?: string | null
          reversal_reason?: string | null
          withdrawal_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "property_withdrawals_ledger_entry_fkey"
            columns: ["ledger_entry_id"]
            isOneToOne: true
            referencedRelation: "ledger_entries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "property_withdrawals_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "property_withdrawals_owner_fkey"
            columns: ["organization_id", "owner_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "property_withdrawals_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "property_withdrawals_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "property_withdrawals_reversal_fk"
            columns: ["organization_id", "reversal_of_id"]
            isOneToOne: false
            referencedRelation: "property_withdrawals"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      public_interest_requests: {
        Row: {
          company_name: string
          full_name: string
          id: string
          message: string | null
          portfolio_size: string | null
          request_type: string
          status: string
          submission_date: string
          submitted_at: string
          updated_at: string
          work_email: string
        }
        Insert: {
          company_name: string
          full_name: string
          id?: string
          message?: string | null
          portfolio_size?: string | null
          request_type: string
          status?: string
          submission_date?: string
          submitted_at?: string
          updated_at?: string
          work_email: string
        }
        Update: {
          company_name?: string
          full_name?: string
          id?: string
          message?: string | null
          portfolio_size?: string | null
          request_type?: string
          status?: string
          submission_date?: string
          submitted_at?: string
          updated_at?: string
          work_email?: string
        }
        Relationships: []
      }
      rent_generation_exceptions: {
        Row: {
          attempt_count: number
          billing_period_start: string
          created_at: string
          error_code: string
          first_attempt_at: string
          generation_source: string
          id: string
          last_attempt_at: string
          last_attempted_by: string | null
          lease_id: string
          organization_id: string
          property_id: string
          resolved_at: string | null
          resolved_invoice_id: string | null
          safe_message: string
          updated_at: string
        }
        Insert: {
          attempt_count?: number
          billing_period_start: string
          created_at?: string
          error_code: string
          first_attempt_at?: string
          generation_source: string
          id?: string
          last_attempt_at?: string
          last_attempted_by?: string | null
          lease_id: string
          organization_id: string
          property_id: string
          resolved_at?: string | null
          resolved_invoice_id?: string | null
          safe_message: string
          updated_at?: string
        }
        Update: {
          attempt_count?: number
          billing_period_start?: string
          created_at?: string
          error_code?: string
          first_attempt_at?: string
          generation_source?: string
          id?: string
          last_attempt_at?: string
          last_attempted_by?: string | null
          lease_id?: string
          organization_id?: string
          property_id?: string
          resolved_at?: string | null
          resolved_invoice_id?: string | null
          safe_message?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "rent_generation_exceptions_invoice_fkey"
            columns: ["organization_id", "resolved_invoice_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_balances"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "rent_generation_exceptions_invoice_fkey"
            columns: ["organization_id", "resolved_invoice_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoices"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "rent_generation_exceptions_lease_fkey"
            columns: ["organization_id", "lease_id"]
            isOneToOne: false
            referencedRelation: "current_leases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "rent_generation_exceptions_lease_fkey"
            columns: ["organization_id", "lease_id"]
            isOneToOne: false
            referencedRelation: "leases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "rent_generation_exceptions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "rent_generation_exceptions_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "rent_generation_exceptions_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
        ]
      }
      rent_policy_versions: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          concessions_support_state: string | null
          created_at: string
          created_by: string | null
          due_day_source: string | null
          effective_from: string
          id: string
          lease_end_proration_rule: string | null
          lease_start_proration_rule: string | null
          lifecycle: string
          mid_period_rent_change_rule: string | null
          notice_period_charging_rule: string | null
          organization_id: string
          policy_default_due_day: number | null
          rent_calculation_timezone: string | null
          rent_free_support_state: string | null
          retired_at: string | null
          retired_by: string | null
          short_month_due_day_rule: string | null
          superseded_at: string | null
          superseded_by: string | null
          supersedes_policy_id: string | null
          supported_frequencies: string[] | null
          updated_at: string
          updated_by: string | null
          version_number: number
          waivers_support_state: string | null
        }
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          concessions_support_state?: string | null
          created_at?: string
          created_by?: string | null
          due_day_source?: string | null
          effective_from: string
          id?: string
          lease_end_proration_rule?: string | null
          lease_start_proration_rule?: string | null
          lifecycle?: string
          mid_period_rent_change_rule?: string | null
          notice_period_charging_rule?: string | null
          organization_id: string
          policy_default_due_day?: number | null
          rent_calculation_timezone?: string | null
          rent_free_support_state?: string | null
          retired_at?: string | null
          retired_by?: string | null
          short_month_due_day_rule?: string | null
          superseded_at?: string | null
          superseded_by?: string | null
          supersedes_policy_id?: string | null
          supported_frequencies?: string[] | null
          updated_at?: string
          updated_by?: string | null
          version_number: number
          waivers_support_state?: string | null
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          concessions_support_state?: string | null
          created_at?: string
          created_by?: string | null
          due_day_source?: string | null
          effective_from?: string
          id?: string
          lease_end_proration_rule?: string | null
          lease_start_proration_rule?: string | null
          lifecycle?: string
          mid_period_rent_change_rule?: string | null
          notice_period_charging_rule?: string | null
          organization_id?: string
          policy_default_due_day?: number | null
          rent_calculation_timezone?: string | null
          rent_free_support_state?: string | null
          retired_at?: string | null
          retired_by?: string | null
          short_month_due_day_rule?: string | null
          superseded_at?: string | null
          superseded_by?: string | null
          supersedes_policy_id?: string | null
          supported_frequencies?: string[] | null
          updated_at?: string
          updated_by?: string | null
          version_number?: number
          waivers_support_state?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "rent_policy_versions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "rent_policy_versions_supersedes_fk"
            columns: ["organization_id", "supersedes_policy_id"]
            isOneToOne: false
            referencedRelation: "rent_policy_versions"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      tasks: {
        Row: {
          actual_cost_amount: number | null
          actual_cost_currency:
            | Database["public"]["Enums"]["currency_code"]
            | null
          actual_cost_date: string | null
          actual_cost_document_id: string | null
          actual_cost_reference: string | null
          archived_at: string | null
          archived_by: string | null
          assignee_person_id: string | null
          blocked_reason: string | null
          branch_id: string | null
          category: string
          checklist: Json
          completed_at: string | null
          cost_estimate_amount: number | null
          cost_estimate_currency:
            | Database["public"]["Enums"]["currency_code"]
            | null
          created_at: string
          created_by: string | null
          description: string | null
          due_date: string | null
          due_time: string | null
          id: string
          organization_id: string
          priority: string
          property_id: string
          recurrence_frequency: string
          recurrence_occurrence_at: string | null
          recurrence_revision_id: string | null
          recurrence_series_id: string | null
          reminder_date: string | null
          reminder_time: string | null
          status: string
          tenant_request_id: string
          timeline_event_id: string | null
          title: string
          unit_id: string | null
          updated_at: string
          updated_by: string | null
          vendor_person_id: string | null
        }
        Insert: {
          actual_cost_amount?: number | null
          actual_cost_currency?:
            | Database["public"]["Enums"]["currency_code"]
            | null
          actual_cost_date?: string | null
          actual_cost_document_id?: string | null
          actual_cost_reference?: string | null
          archived_at?: string | null
          archived_by?: string | null
          assignee_person_id?: string | null
          blocked_reason?: string | null
          branch_id?: string | null
          category?: string
          checklist?: Json
          completed_at?: string | null
          cost_estimate_amount?: number | null
          cost_estimate_currency?:
            | Database["public"]["Enums"]["currency_code"]
            | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          due_date?: string | null
          due_time?: string | null
          id?: string
          organization_id: string
          priority?: string
          property_id: string
          recurrence_frequency?: string
          recurrence_occurrence_at?: string | null
          recurrence_revision_id?: string | null
          recurrence_series_id?: string | null
          reminder_date?: string | null
          reminder_time?: string | null
          status?: string
          tenant_request_id: string
          timeline_event_id?: string | null
          title: string
          unit_id?: string | null
          updated_at?: string
          updated_by?: string | null
          vendor_person_id?: string | null
        }
        Update: {
          actual_cost_amount?: number | null
          actual_cost_currency?:
            | Database["public"]["Enums"]["currency_code"]
            | null
          actual_cost_date?: string | null
          actual_cost_document_id?: string | null
          actual_cost_reference?: string | null
          archived_at?: string | null
          archived_by?: string | null
          assignee_person_id?: string | null
          blocked_reason?: string | null
          branch_id?: string | null
          category?: string
          checklist?: Json
          completed_at?: string | null
          cost_estimate_amount?: number | null
          cost_estimate_currency?:
            | Database["public"]["Enums"]["currency_code"]
            | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          due_date?: string | null
          due_time?: string | null
          id?: string
          organization_id?: string
          priority?: string
          property_id?: string
          recurrence_frequency?: string
          recurrence_occurrence_at?: string | null
          recurrence_revision_id?: string | null
          recurrence_series_id?: string | null
          reminder_date?: string | null
          reminder_time?: string | null
          status?: string
          tenant_request_id?: string
          timeline_event_id?: string | null
          title?: string
          unit_id?: string | null
          updated_at?: string
          updated_by?: string | null
          vendor_person_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tasks_actual_cost_document_fkey"
            columns: ["actual_cost_document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_assignee_person_fk"
            columns: ["organization_id", "assignee_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tasks_branch_fk"
            columns: ["organization_id", "branch_id"]
            isOneToOne: false
            referencedRelation: "organization_branches"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tasks_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_property_fk"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_property_fk"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["property_id"]
          },
          {
            foreignKeyName: "tasks_recurrence_revision_id_fkey"
            columns: ["recurrence_revision_id"]
            isOneToOne: false
            referencedRelation: "maintenance_recurrence_revisions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_recurrence_series_id_fkey"
            columns: ["recurrence_series_id"]
            isOneToOne: false
            referencedRelation: "maintenance_recurrence_series"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_request_fk"
            columns: ["tenant_request_id"]
            isOneToOne: false
            referencedRelation: "tenant_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_timeline_event_id_fkey"
            columns: ["timeline_event_id"]
            isOneToOne: false
            referencedRelation: "timeline_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_unit_fk"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_vendor_person_fk"
            columns: ["vendor_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["id"]
          },
        ]
      }
      tenant_commercial_document_artifacts: {
        Row: {
          content_type: string | null
          created_at: string
          document_number: string
          failure_message: string | null
          filename: string | null
          financial_generation: number
          id: string
          organization_id: string
          presentation_snapshot: Json | null
          publication_status: string
          published_at: string | null
          published_by: string | null
          renderer_version: string | null
          sha256: string | null
          size_bytes: number | null
          source_id: string
          source_kind: string
          storage_object_id: string | null
          storage_object_version: string | null
          storage_path: string | null
        }
        Insert: {
          content_type?: string | null
          created_at?: string
          document_number: string
          failure_message?: string | null
          filename?: string | null
          financial_generation?: number
          id?: string
          organization_id: string
          presentation_snapshot?: Json | null
          publication_status: string
          published_at?: string | null
          published_by?: string | null
          renderer_version?: string | null
          sha256?: string | null
          size_bytes?: number | null
          source_id: string
          source_kind: string
          storage_object_id?: string | null
          storage_object_version?: string | null
          storage_path?: string | null
        }
        Update: {
          content_type?: string | null
          created_at?: string
          document_number?: string
          failure_message?: string | null
          filename?: string | null
          financial_generation?: number
          id?: string
          organization_id?: string
          presentation_snapshot?: Json | null
          publication_status?: string
          published_at?: string | null
          published_by?: string | null
          renderer_version?: string | null
          sha256?: string | null
          size_bytes?: number | null
          source_id?: string
          source_kind?: string
          storage_object_id?: string | null
          storage_object_version?: string | null
          storage_path?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tenant_commercial_document_artifacts_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      tenant_credit_occurrences: {
        Row: {
          amount: number
          correction_occurrence_id: string
          created_at: string
          created_by: string
          currency: Database["public"]["Enums"]["currency_code"]
          custody_kind: string
          id: string
          lease_id: string
          occurred_on: string
          organization_id: string
          owner_person_id: string | null
          property_id: string
          reason: string
          source_settlement_id: string
          source_settlement_kind: string
          tenant_invoice_id: string
          tenant_person_id: string
          unit_id: string | null
        }
        Insert: {
          amount: number
          correction_occurrence_id: string
          created_at?: string
          created_by: string
          currency: Database["public"]["Enums"]["currency_code"]
          custody_kind: string
          id?: string
          lease_id: string
          occurred_on: string
          organization_id: string
          owner_person_id?: string | null
          property_id: string
          reason: string
          source_settlement_id: string
          source_settlement_kind: string
          tenant_invoice_id: string
          tenant_person_id: string
          unit_id?: string | null
        }
        Update: {
          amount?: number
          correction_occurrence_id?: string
          created_at?: string
          created_by?: string
          currency?: Database["public"]["Enums"]["currency_code"]
          custody_kind?: string
          id?: string
          lease_id?: string
          occurred_on?: string
          organization_id?: string
          owner_person_id?: string | null
          property_id?: string
          reason?: string
          source_settlement_id?: string
          source_settlement_kind?: string
          tenant_invoice_id?: string
          tenant_person_id?: string
          unit_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tenant_credit_occurrences_correction_fkey"
            columns: ["organization_id", "correction_occurrence_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_corrections"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_credit_occurrences_invoice_fkey"
            columns: ["organization_id", "tenant_invoice_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_balances"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_credit_occurrences_invoice_fkey"
            columns: ["organization_id", "tenant_invoice_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoices"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_credit_occurrences_lease_fkey"
            columns: ["organization_id", "lease_id"]
            isOneToOne: false
            referencedRelation: "current_leases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_credit_occurrences_lease_fkey"
            columns: ["organization_id", "lease_id"]
            isOneToOne: false
            referencedRelation: "leases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_credit_occurrences_org_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tenant_credit_occurrences_owner_fkey"
            columns: ["organization_id", "owner_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_credit_occurrences_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_credit_occurrences_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "tenant_credit_occurrences_tenant_fkey"
            columns: ["organization_id", "tenant_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_credit_occurrences_unit_fkey"
            columns: ["organization_id", "unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      tenant_invoice_corrections: {
        Row: {
          action: string
          affected_line_count: number
          corrected_due_date: string | null
          corrected_due_day: number | null
          corrected_rent_amount: number | null
          correction_business_date: string | null
          created_at: string
          created_by: string
          currency: Database["public"]["Enums"]["currency_code"]
          evidence_recognized_on: string
          id: string
          idempotency_key: string
          organization_id: string
          original_due_date: string | null
          original_due_day: number | null
          original_rent_amount: number | null
          payload_hash: string
          preview_hash: string | null
          property_id: string
          reason: string
          source_billing_term_id: string | null
          source_identity: Json
          target_invoice_line_id: string | null
          tenant_invoice_id: string
          unit_id: string | null
        }
        Insert: {
          action: string
          affected_line_count: number
          corrected_due_date?: string | null
          corrected_due_day?: number | null
          corrected_rent_amount?: number | null
          correction_business_date?: string | null
          created_at?: string
          created_by: string
          currency: Database["public"]["Enums"]["currency_code"]
          evidence_recognized_on: string
          id?: string
          idempotency_key: string
          organization_id: string
          original_due_date?: string | null
          original_due_day?: number | null
          original_rent_amount?: number | null
          payload_hash: string
          preview_hash?: string | null
          property_id: string
          reason: string
          source_billing_term_id?: string | null
          source_identity: Json
          target_invoice_line_id?: string | null
          tenant_invoice_id: string
          unit_id?: string | null
        }
        Update: {
          action?: string
          affected_line_count?: number
          corrected_due_date?: string | null
          corrected_due_day?: number | null
          corrected_rent_amount?: number | null
          correction_business_date?: string | null
          created_at?: string
          created_by?: string
          currency?: Database["public"]["Enums"]["currency_code"]
          evidence_recognized_on?: string
          id?: string
          idempotency_key?: string
          organization_id?: string
          original_due_date?: string | null
          original_due_day?: number | null
          original_rent_amount?: number | null
          payload_hash?: string
          preview_hash?: string | null
          property_id?: string
          reason?: string
          source_billing_term_id?: string | null
          source_identity?: Json
          target_invoice_line_id?: string | null
          tenant_invoice_id?: string
          unit_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tenant_invoice_corrections_invoice_fkey"
            columns: ["organization_id", "tenant_invoice_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_balances"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoice_corrections_invoice_fkey"
            columns: ["organization_id", "tenant_invoice_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoices"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoice_corrections_organization_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tenant_invoice_corrections_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoice_corrections_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "tenant_invoice_corrections_source_billing_term_fkey"
            columns: ["source_billing_term_id"]
            isOneToOne: false
            referencedRelation: "lease_billing_terms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tenant_invoice_corrections_target_line_fkey"
            columns: ["organization_id", "target_invoice_line_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_line_balances"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoice_corrections_target_line_fkey"
            columns: ["organization_id", "target_invoice_line_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_lines"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoice_corrections_unit_fkey"
            columns: ["organization_id", "unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      tenant_invoice_lines: {
        Row: {
          amount: number
          audit_actors: Json | null
          correction_occurrence_id: string | null
          created_at: string
          created_by: string | null
          currency: Database["public"]["Enums"]["currency_code"]
          customer_label: string
          description: string | null
          finance_category_id: string | null
          id: string
          income_item_id: string | null
          internal_cost_amount: number | null
          internal_markup_amount: number
          invoice_id: string
          line_type: string
          organization_id: string
          property_id: string
          recognized_on: string
          reversal_of_id: string | null
          sort_order: number
          supersedes_line_id: string | null
          unit_id: string | null
        }
        Insert: {
          amount: number
          audit_actors?: Json | null
          correction_occurrence_id?: string | null
          created_at?: string
          created_by?: string | null
          currency: Database["public"]["Enums"]["currency_code"]
          customer_label: string
          description?: string | null
          finance_category_id?: string | null
          id?: string
          income_item_id?: string | null
          internal_cost_amount?: number | null
          internal_markup_amount?: number
          invoice_id: string
          line_type: string
          organization_id: string
          property_id: string
          recognized_on: string
          reversal_of_id?: string | null
          sort_order: number
          supersedes_line_id?: string | null
          unit_id?: string | null
        }
        Update: {
          amount?: number
          audit_actors?: Json | null
          correction_occurrence_id?: string | null
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          customer_label?: string
          description?: string | null
          finance_category_id?: string | null
          id?: string
          income_item_id?: string | null
          internal_cost_amount?: number | null
          internal_markup_amount?: number
          invoice_id?: string
          line_type?: string
          organization_id?: string
          property_id?: string
          recognized_on?: string
          reversal_of_id?: string | null
          sort_order?: number
          supersedes_line_id?: string | null
          unit_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tenant_invoice_lines_correction_fkey"
            columns: ["organization_id", "correction_occurrence_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_corrections"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoice_lines_finance_category_id_fkey"
            columns: ["finance_category_id"]
            isOneToOne: false
            referencedRelation: "finance_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tenant_invoice_lines_income_fkey"
            columns: ["organization_id", "income_item_id"]
            isOneToOne: true
            referencedRelation: "finance_income_items"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoice_lines_invoice_fkey"
            columns: ["organization_id", "invoice_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_balances"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoice_lines_invoice_fkey"
            columns: ["organization_id", "invoice_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoices"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoice_lines_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tenant_invoice_lines_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoice_lines_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "tenant_invoice_lines_reversal_fkey"
            columns: ["organization_id", "reversal_of_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_line_balances"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoice_lines_reversal_fkey"
            columns: ["organization_id", "reversal_of_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_lines"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoice_lines_successor_fkey"
            columns: ["organization_id", "supersedes_line_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_line_balances"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoice_lines_successor_fkey"
            columns: ["organization_id", "supersedes_line_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_lines"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoice_lines_unit_fkey"
            columns: ["organization_id", "unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      tenant_invoice_payment_allocations: {
        Row: {
          allocation_order: number
          amount: number
          audit_actors: Json | null
          created_at: string
          created_by: string | null
          finance_receipt_id: string
          id: string
          income_item_id: string
          invoice_id: string
          invoice_line_id: string
          organization_id: string
          payment_id: string
          reversal_of_allocation_id: string | null
          signed_amount: number | null
        }
        Insert: {
          allocation_order: number
          amount: number
          audit_actors?: Json | null
          created_at?: string
          created_by?: string | null
          finance_receipt_id: string
          id?: string
          income_item_id: string
          invoice_id: string
          invoice_line_id: string
          organization_id: string
          payment_id: string
          reversal_of_allocation_id?: string | null
          signed_amount?: number | null
        }
        Update: {
          allocation_order?: number
          amount?: number
          audit_actors?: Json | null
          created_at?: string
          created_by?: string | null
          finance_receipt_id?: string
          id?: string
          income_item_id?: string
          invoice_id?: string
          invoice_line_id?: string
          organization_id?: string
          payment_id?: string
          reversal_of_allocation_id?: string | null
          signed_amount?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "tenant_invoice_payment_allocations_income_fkey"
            columns: ["organization_id", "income_item_id"]
            isOneToOne: false
            referencedRelation: "finance_income_items"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoice_payment_allocations_invoice_fkey"
            columns: ["organization_id", "invoice_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_balances"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoice_payment_allocations_invoice_fkey"
            columns: ["organization_id", "invoice_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoices"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoice_payment_allocations_line_fkey"
            columns: ["organization_id", "invoice_line_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_line_balances"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoice_payment_allocations_line_fkey"
            columns: ["organization_id", "invoice_line_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_lines"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoice_payment_allocations_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tenant_invoice_payment_allocations_payment_fkey"
            columns: ["organization_id", "payment_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_payments"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoice_payment_allocations_receipt_fkey"
            columns: ["organization_id", "finance_receipt_id"]
            isOneToOne: false
            referencedRelation: "finance_receipts"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoice_payment_allocations_reversal_scope_fkey"
            columns: ["organization_id", "reversal_of_allocation_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_payment_allocations"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      tenant_invoice_payments: {
        Row: {
          amount: number
          audit_actors: Json | null
          created_at: string
          created_by: string | null
          currency: Database["public"]["Enums"]["currency_code"]
          financial_generation: number
          id: string
          invoice_id: string
          organization_id: string
          receipt_number: string
          received_date: string
          reconciliation_source_id: string
          reference: string | null
          reversal_of_id: string | null
          reversal_reason: string | null
        }
        Insert: {
          amount: number
          audit_actors?: Json | null
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          financial_generation?: number
          id?: string
          invoice_id: string
          organization_id: string
          receipt_number: string
          received_date: string
          reconciliation_source_id: string
          reference?: string | null
          reversal_of_id?: string | null
          reversal_reason?: string | null
        }
        Update: {
          amount?: number
          audit_actors?: Json | null
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          financial_generation?: number
          id?: string
          invoice_id?: string
          organization_id?: string
          receipt_number?: string
          received_date?: string
          reconciliation_source_id?: string
          reference?: string | null
          reversal_of_id?: string | null
          reversal_reason?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tenant_invoice_payments_invoice_fkey"
            columns: ["organization_id", "invoice_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_balances"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoice_payments_invoice_fkey"
            columns: ["organization_id", "invoice_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoices"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoice_payments_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tenant_invoice_payments_reversal_scope_fkey"
            columns: ["organization_id", "reversal_of_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_payments"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoice_payments_source_fkey"
            columns: ["organization_id", "reconciliation_source_id"]
            isOneToOne: false
            referencedRelation: "financial_reconciliation_sources"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      tenant_invoice_rent_segments: {
        Row: {
          amount: number
          created_at: string
          created_by: string
          full_period_amount: number
          id: string
          invoice_id: string
          lease_id: string
          lease_term_id: string
          organization_id: string
          proration_rule: string
          segment_end: string
          segment_order: number
          segment_start: string
        }
        Insert: {
          amount: number
          created_at?: string
          created_by: string
          full_period_amount: number
          id?: string
          invoice_id: string
          lease_id: string
          lease_term_id: string
          organization_id: string
          proration_rule: string
          segment_end: string
          segment_order: number
          segment_start: string
        }
        Update: {
          amount?: number
          created_at?: string
          created_by?: string
          full_period_amount?: number
          id?: string
          invoice_id?: string
          lease_id?: string
          lease_term_id?: string
          organization_id?: string
          proration_rule?: string
          segment_end?: string
          segment_order?: number
          segment_start?: string
        }
        Relationships: [
          {
            foreignKeyName: "tenant_invoice_rent_segments_invoice_fk"
            columns: ["organization_id", "invoice_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_balances"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoice_rent_segments_invoice_fk"
            columns: ["organization_id", "invoice_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoices"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoice_rent_segments_term_fk"
            columns: ["organization_id", "lease_id", "lease_term_id"]
            isOneToOne: false
            referencedRelation: "lease_terms"
            referencedColumns: ["organization_id", "lease_id", "id"]
          },
        ]
      }
      tenant_invoices: {
        Row: {
          audit_actors: Json | null
          base_rent_amount: number | null
          billing_period_end: string
          billing_period_start: string
          billing_term_id: string
          collection_route: string
          created_at: string
          created_by: string | null
          currency: Database["public"]["Enums"]["currency_code"]
          due_date: string
          financial_generation: number
          generated_at: string | null
          generation_source: string | null
          id: string
          invoice_number: string
          is_prorated: boolean | null
          issue_date: string
          lease_id: string
          lease_term_id: string | null
          lifecycle: string
          management_fee_amount: number | null
          management_fee_mode: string | null
          management_fee_value: number | null
          occupant_labels: string[]
          organization_id: string
          property_id: string
          recipient_kind: string
          recipient_label: string
          recipient_person_id: string
          rent_policy_version_id: string | null
          total_amount: number
          unit_id: string | null
          voided_at: string | null
          voided_by: string | null
        }
        Insert: {
          audit_actors?: Json | null
          base_rent_amount?: number | null
          billing_period_end: string
          billing_period_start: string
          billing_term_id: string
          collection_route: string
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          due_date: string
          financial_generation?: number
          generated_at?: string | null
          generation_source?: string | null
          id?: string
          invoice_number: string
          is_prorated?: boolean | null
          issue_date: string
          lease_id: string
          lease_term_id?: string | null
          lifecycle?: string
          management_fee_amount?: number | null
          management_fee_mode?: string | null
          management_fee_value?: number | null
          occupant_labels?: string[]
          organization_id: string
          property_id: string
          recipient_kind: string
          recipient_label: string
          recipient_person_id: string
          rent_policy_version_id?: string | null
          total_amount: number
          unit_id?: string | null
          voided_at?: string | null
          voided_by?: string | null
        }
        Update: {
          audit_actors?: Json | null
          base_rent_amount?: number | null
          billing_period_end?: string
          billing_period_start?: string
          billing_term_id?: string
          collection_route?: string
          created_at?: string
          created_by?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          due_date?: string
          financial_generation?: number
          generated_at?: string | null
          generation_source?: string | null
          id?: string
          invoice_number?: string
          is_prorated?: boolean | null
          issue_date?: string
          lease_id?: string
          lease_term_id?: string | null
          lifecycle?: string
          management_fee_amount?: number | null
          management_fee_mode?: string | null
          management_fee_value?: number | null
          occupant_labels?: string[]
          organization_id?: string
          property_id?: string
          recipient_kind?: string
          recipient_label?: string
          recipient_person_id?: string
          rent_policy_version_id?: string | null
          total_amount?: number
          unit_id?: string | null
          voided_at?: string | null
          voided_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tenant_invoices_billing_term_fkey"
            columns: ["organization_id", "lease_id", "billing_term_id"]
            isOneToOne: false
            referencedRelation: "lease_billing_terms"
            referencedColumns: ["organization_id", "lease_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoices_lease_fkey"
            columns: ["organization_id", "lease_id"]
            isOneToOne: false
            referencedRelation: "current_leases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoices_lease_fkey"
            columns: ["organization_id", "lease_id"]
            isOneToOne: false
            referencedRelation: "leases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoices_lease_term_fkey"
            columns: ["organization_id", "lease_id", "lease_term_id"]
            isOneToOne: false
            referencedRelation: "lease_terms"
            referencedColumns: ["organization_id", "lease_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoices_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tenant_invoices_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoices_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "tenant_invoices_recipient_fkey"
            columns: ["organization_id", "recipient_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoices_rent_policy_fkey"
            columns: ["organization_id", "rent_policy_version_id"]
            isOneToOne: false
            referencedRelation: "rent_policy_versions"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      tenant_requests: {
        Row: {
          archived_at: string | null
          archived_by: string | null
          category: string
          created_at: string
          created_by: string | null
          description: string | null
          id: string
          organization_id: string
          priority: string
          property_id: string
          request_type: string
          requested_at: string
          requested_by_person_id: string | null
          status: string
          title: string
          unit_id: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          archived_at?: string | null
          archived_by?: string | null
          category?: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          organization_id: string
          priority?: string
          property_id: string
          request_type?: string
          requested_at?: string
          requested_by_person_id?: string | null
          status?: string
          title: string
          unit_id?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          archived_at?: string | null
          archived_by?: string | null
          category?: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          organization_id?: string
          priority?: string
          property_id?: string
          request_type?: string
          requested_at?: string
          requested_by_person_id?: string | null
          status?: string
          title?: string
          unit_id?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tenant_requests_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tenant_requests_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tenant_requests_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["property_id"]
          },
          {
            foreignKeyName: "tenant_requests_requested_by_person_id_fkey"
            columns: ["requested_by_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tenant_requests_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      timeline_events: {
        Row: {
          archived_at: string | null
          archived_by: string | null
          cost_amount: number | null
          cost_currency: Database["public"]["Enums"]["currency_code"] | null
          created_at: string
          created_by: string | null
          description: string | null
          event_date: string
          event_type: Database["public"]["Enums"]["timeline_event_type"]
          id: string
          lease_id: string | null
          ledger_entry_id: string | null
          organization_id: string
          property_id: string
          title: string
          unit_id: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          archived_at?: string | null
          archived_by?: string | null
          cost_amount?: number | null
          cost_currency?: Database["public"]["Enums"]["currency_code"] | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          event_date: string
          event_type: Database["public"]["Enums"]["timeline_event_type"]
          id?: string
          lease_id?: string | null
          ledger_entry_id?: string | null
          organization_id: string
          property_id: string
          title: string
          unit_id?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          archived_at?: string | null
          archived_by?: string | null
          cost_amount?: number | null
          cost_currency?: Database["public"]["Enums"]["currency_code"] | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          event_date?: string
          event_type?: Database["public"]["Enums"]["timeline_event_type"]
          id?: string
          lease_id?: string | null
          ledger_entry_id?: string | null
          organization_id?: string
          property_id?: string
          title?: string
          unit_id?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "timeline_events_lease_id_fkey"
            columns: ["lease_id"]
            isOneToOne: false
            referencedRelation: "current_leases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "timeline_events_lease_id_fkey"
            columns: ["lease_id"]
            isOneToOne: false
            referencedRelation: "leases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "timeline_events_ledger_entry_id_fkey"
            columns: ["ledger_entry_id"]
            isOneToOne: false
            referencedRelation: "ledger_entries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "timeline_events_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "timeline_events_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "timeline_events_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["property_id"]
          },
          {
            foreignKeyName: "timeline_events_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      units: {
        Row: {
          archived_at: string | null
          archived_by: string | null
          bathroom_count: number | null
          bedroom_count: number | null
          created_at: string
          created_by: string | null
          current_rent_amount: number | null
          current_rent_currency:
            | Database["public"]["Enums"]["currency_code"]
            | null
          floor: string | null
          id: string
          organization_id: string
          property_id: string
          size_sqm: number | null
          status: string
          unit_number: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          archived_at?: string | null
          archived_by?: string | null
          bathroom_count?: number | null
          bedroom_count?: number | null
          created_at?: string
          created_by?: string | null
          current_rent_amount?: number | null
          current_rent_currency?:
            | Database["public"]["Enums"]["currency_code"]
            | null
          floor?: string | null
          id?: string
          organization_id: string
          property_id: string
          size_sqm?: number | null
          status?: string
          unit_number: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          archived_at?: string | null
          archived_by?: string | null
          bathroom_count?: number | null
          bedroom_count?: number | null
          created_at?: string
          created_by?: string | null
          current_rent_amount?: number | null
          current_rent_currency?:
            | Database["public"]["Enums"]["currency_code"]
            | null
          floor?: string | null
          id?: string
          organization_id?: string
          property_id?: string
          size_sqm?: number | null
          status?: string
          unit_number?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "units_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "units_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "units_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["property_id"]
          },
        ]
      }
      vendor_profiles: {
        Row: {
          archived_at: string | null
          archived_by: string | null
          created_at: string
          created_by: string | null
          id: string
          organization_id: string
          person_id: string
          preferred: boolean
          service_area: string | null
          service_category: string | null
          status: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          archived_at?: string | null
          archived_by?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          organization_id: string
          person_id: string
          preferred?: boolean
          service_area?: string | null
          service_category?: string | null
          status?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          archived_at?: string | null
          archived_by?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          organization_id?: string
          person_id?: string
          preferred?: boolean
          service_area?: string | null
          service_category?: string | null
          status?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "vendor_profiles_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vendor_profiles_person_fk"
            columns: ["organization_id", "person_id"]
            isOneToOne: true
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
    }
    Views: {
      current_leases: {
        Row: {
          archived_at: string | null
          archived_by: string | null
          created_at: string | null
          created_by: string | null
          deposit_amount: number | null
          deposit_currency: Database["public"]["Enums"]["currency_code"] | null
          id: string | null
          lease_end_date: string | null
          lease_start_date: string | null
          lease_term_id: string | null
          monthly_rent_amount: number | null
          monthly_rent_currency:
            | Database["public"]["Enums"]["currency_code"]
            | null
          organization_id: string | null
          primary_tenant_person_id: string | null
          property_id: string | null
          status: string | null
          tenant_name: string | null
          unit_id: string | null
          updated_at: string | null
          updated_by: string | null
        }
        Relationships: [
          {
            foreignKeyName: "leases_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leases_primary_tenant_person_fk"
            columns: ["organization_id", "primary_tenant_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "leases_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leases_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["property_id"]
          },
          {
            foreignKeyName: "leases_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      money_moves: {
        Row: {
          amount: number | null
          corrects_source_id: string | null
          currency: Database["public"]["Enums"]["currency_code"] | null
          deposit_effect: number | null
          happened_on: string | null
          kind: string | null
          lease_id: string | null
          not_clear: boolean | null
          not_clear_note: string | null
          note: string | null
          organization_id: string | null
          owner_effect: number | null
          owner_person_id: string | null
          payee: string | null
          property_id: string | null
          source_id: string | null
          source_type: string | null
          typed_at: string | null
          typed_by: string | null
          unit_id: string | null
        }
        Relationships: []
      }
      owner_invoice_balances: {
        Row: {
          balance_due: number | null
          billing_period_start: string | null
          created_at: string | null
          created_by: string | null
          currency: Database["public"]["Enums"]["currency_code"] | null
          due_date: string | null
          id: string | null
          idempotency_key: string | null
          invoice_number: string | null
          issue_date: string | null
          lifecycle: string | null
          organization_id: string | null
          owner_person_id: string | null
          paid_by_owner: number | null
          paid_from_held_cash: number | null
          payment_status: string | null
          property_id: string | null
          total_amount: number | null
          voided_at: string | null
          voided_by: string | null
        }
        Relationships: [
          {
            foreignKeyName: "owner_invoices_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "owner_invoices_owner_fkey"
            columns: ["organization_id", "owner_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_invoices_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_invoices_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
        ]
      }
      owner_opening_balance_known_authority_v1: {
        Row: {
          authority_state: string | null
          component:
            | Database["public"]["Enums"]["owner_balance_component"]
            | null
          currency: Database["public"]["Enums"]["currency_code"] | null
          current_amount: number | null
          effective_date: string | null
          entry_count: number | null
          latest_entry_at: string | null
          organization_id: string | null
          owner_person_id: string | null
          property_id: string | null
        }
        Relationships: [
          {
            foreignKeyName: "owner_opening_balance_entries_organization_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "owner_opening_balance_entries_owner_person_fkey"
            columns: ["organization_id", "owner_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_opening_balance_entries_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_opening_balance_entries_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
        ]
      }
      owner_statement_moves: {
        Row: {
          amount: number | null
          carried_forward: boolean | null
          corrects_source_id: string | null
          currency: Database["public"]["Enums"]["currency_code"] | null
          deposit_effect: number | null
          happened_on: string | null
          kind: string | null
          lease_id: string | null
          not_clear: boolean | null
          not_clear_note: string | null
          note: string | null
          organization_id: string | null
          owner_effect: number | null
          owner_person_id: string | null
          payee: string | null
          property_id: string | null
          source_id: string | null
          source_type: string | null
          statement_month: string | null
          typed_at: string | null
          typed_by: string | null
          unit_id: string | null
        }
        Relationships: []
      }
      pilot_owner_opening_activity: {
        Row: {
          amount: number | null
          created_at: string | null
          effective_date: string | null
          entry_id: string | null
          organization_id: string | null
          property_id: string | null
          unit_id: string | null
        }
        Relationships: [
          {
            foreignKeyName: "owner_opening_balance_entries_organization_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "owner_opening_balance_entries_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "owner_opening_balance_entries_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
        ]
      }
      property_account_entries: {
        Row: {
          amount: number | null
          balance_effect: number | null
          category: string | null
          created_at: string | null
          event_date: string | null
          label: string | null
          lease_id: string | null
          note: string | null
          organization_id: string | null
          property_id: string | null
          running_balance: number | null
          source_id: string | null
          source_type: string | null
          unit_id: string | null
        }
        Relationships: []
      }
      property_finance_positions: {
        Row: {
          available_withdrawal: number | null
          cash_held_by_ips: number | null
          currency: Database["public"]["Enums"]["currency_code"] | null
          management_fee_expense: number | null
          organization_id: string | null
          owner_expense: number | null
          owner_owes_ips: number | null
          owner_person_id: string | null
          property_code: string | null
          property_id: string | null
          property_name: string | null
          rent_income: number | null
          running_balance: number | null
          withdrawals: number | null
        }
        Relationships: [
          {
            foreignKeyName: "properties_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      tenant_invoice_balances: {
        Row: {
          balance_due: number | null
          billing_period_end: string | null
          billing_period_start: string | null
          billing_term_id: string | null
          collected_by_owner: number | null
          collection_route: string | null
          created_at: string | null
          created_by: string | null
          currency: Database["public"]["Enums"]["currency_code"] | null
          deposit_settled_amount: number | null
          due_date: string | null
          id: string | null
          invoice_number: string | null
          is_overdue: boolean | null
          issue_date: string | null
          lease_id: string | null
          lifecycle: string | null
          occupant_labels: string[] | null
          organization_id: string | null
          paid_through_ips: number | null
          payment_status: string | null
          property_id: string | null
          recipient_kind: string | null
          recipient_label: string | null
          recipient_person_id: string | null
          total_amount: number | null
          unit_id: string | null
          voided_at: string | null
          voided_by: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tenant_invoices_billing_term_fkey"
            columns: ["organization_id", "lease_id", "billing_term_id"]
            isOneToOne: false
            referencedRelation: "lease_billing_terms"
            referencedColumns: ["organization_id", "lease_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoices_lease_fkey"
            columns: ["organization_id", "lease_id"]
            isOneToOne: false
            referencedRelation: "current_leases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoices_lease_fkey"
            columns: ["organization_id", "lease_id"]
            isOneToOne: false
            referencedRelation: "leases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoices_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tenant_invoices_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoices_property_fkey"
            columns: ["organization_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_finance_positions"
            referencedColumns: ["organization_id", "property_id"]
          },
          {
            foreignKeyName: "tenant_invoices_recipient_fkey"
            columns: ["organization_id", "recipient_person_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      tenant_invoice_line_balances: {
        Row: {
          amount: number | null
          balance_due: number | null
          created_at: string | null
          created_by: string | null
          customer_label: string | null
          deposit_settled_amount: number | null
          description: string | null
          id: string | null
          income_item_id: string | null
          internal_cost_amount: number | null
          internal_markup_amount: number | null
          invoice_id: string | null
          line_type: string | null
          organization_id: string | null
          sort_order: number | null
        }
        Relationships: [
          {
            foreignKeyName: "tenant_invoice_lines_income_fkey"
            columns: ["organization_id", "income_item_id"]
            isOneToOne: true
            referencedRelation: "finance_income_items"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoice_lines_invoice_fkey"
            columns: ["organization_id", "invoice_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoice_balances"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoice_lines_invoice_fkey"
            columns: ["organization_id", "invoice_id"]
            isOneToOne: false
            referencedRelation: "tenant_invoices"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tenant_invoice_lines_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      abandon_ips_cutover_batch: {
        Args: {
          p_batch_id: string
          p_idempotency_key: string
          p_organization_id: string
          p_reason: string
        }
        Returns: Json
      }
      accept_organization_invitation: {
        Args: { p_invitation_id: string }
        Returns: string
      }
      activate_organization_ordinary_access: {
        Args: {
          p_confirm: boolean
          p_expected_impact_fingerprint: string
          p_expected_version: number
          p_organization_id: string
        }
        Returns: Json
      }
      allocate_owner_event: {
        Args: {
          p_idempotency_key: string
          p_organization_id: string
          p_source_line_id: string
          p_source_type: string
        }
        Returns: Json
      }
      allocate_owner_event_branch106: {
        Args: {
          p_idempotency_key: string
          p_organization_id: string
          p_source_line_id: string
          p_source_type: string
        }
        Returns: Json
      }
      answer_owner_earlier_payment: {
        Args: {
          p_answer: string
          p_months: string[]
          p_organization_id: string
          p_owner_person_id: string
          p_property_id: string
        }
        Returns: undefined
      }
      apply_deposit_to_rent: {
        Args: {
          p_allocations: Json
          p_date: string
          p_deposit: string
          p_invoice: string
          p_key: string
          p_org: string
          p_reason: string
        }
        Returns: string
      }
      apply_retained_deposit_to_owner: {
        Args: {
          p_fingerprint: string
          p_flag_id: string
          p_organization_id: string
          p_verified: boolean
        }
        Returns: string
      }
      approve_financial_reset_zero_plan: {
        Args: { p_operation_id: string; p_review_sha256: string }
        Returns: undefined
      }
      approve_rent_policy_version: {
        Args: { p_organization_id: string; p_policy_id: string }
        Returns: string
      }
      archive_asset_photo: {
        Args: { p_organization_id: string; p_photo_id: string }
        Returns: string
      }
      archive_document: {
        Args: { p_document_id: string; p_organization_id: string }
        Returns: string
      }
      archive_financial_reconciliation_source: {
        Args: { p_organization_id: string; p_source_id: string }
        Returns: string
      }
      archive_lease: {
        Args: { p_lease_id: string; p_organization_id: string }
        Returns: string
      }
      archive_maintenance_task: {
        Args: { p_organization_id: string; p_task_id: string }
        Returns: string
      }
      archive_organization_branch: {
        Args: { p_branch_id: string; p_organization_id: string }
        Returns: string
      }
      archive_organization_role: {
        Args: {
          p_expected_version: number
          p_organization_id: string
          p_role_id: string
        }
        Returns: string
      }
      archive_organization_team: {
        Args: { p_organization_id: string; p_team_id: string }
        Returns: string
      }
      archive_person: {
        Args: { p_organization_id: string; p_person_id: string }
        Returns: string
      }
      archive_person_branch_relationship: {
        Args: { p_organization_id: string; p_relationship_id: string }
        Returns: string
      }
      archive_property: {
        Args: { p_organization_id: string; p_property_id: string }
        Returns: string
      }
      archive_timeline_event: {
        Args: { p_event_id: string; p_organization_id: string }
        Returns: string
      }
      archive_unit: {
        Args: { p_organization_id: string; p_unit_id: string }
        Returns: string
      }
      assert_privileged_email_step_up_satisfied: {
        Args: {
          p_organization_id: string
          p_session_id: string
          p_user_id: string
        }
        Returns: boolean
      }
      assign_maintenance_task: {
        Args: {
          p_assignee_person_id: string
          p_branch_id: string
          p_organization_id: string
          p_task_id: string
        }
        Returns: string
      }
      assign_property_branch: {
        Args: {
          p_branch_id: string
          p_organization_id: string
          p_property_id: string
        }
        Returns: string
      }
      attest_tenant_commercial_document_upload: {
        Args: {
          p_actor_id: string
          p_organization_id: string
          p_presentation_snapshot: Json
          p_renderer_version: string
          p_sha256: string
          p_size_bytes: number
          p_source_id: string
          p_source_kind: string
          p_storage_object_id: string
          p_storage_object_version: string
          p_storage_path: string
        }
        Returns: string
      }
      authorize_financial_reset_hosted_action: {
        Args: { p_action: string; p_binding: Json }
        Returns: string
      }
      begin_deposit_rent_journal_attempt: {
        Args: {
          p_key: string
          p_lease: string
          p_org: string
          p_payload_hash: string
          p_revision: number
          p_token: string
        }
        Returns: Json
      }
      begin_maintenance_automation_run: {
        Args: { p_limit?: number; p_run_id: string }
        Returns: Json
      }
      begin_paid_cost_evidence_cleanup: {
        Args: { p_organization_id: string; p_storage_path: string }
        Returns: boolean
      }
      begin_tenant_commercial_document_cleanup: {
        Args: {
          p_organization_id: string
          p_source_id: string
          p_source_kind: string
          p_storage_object_id: string
          p_storage_object_version: string
          p_storage_path: string
        }
        Returns: string
      }
      cancel_expense_transaction: {
        Args: {
          p_idempotency_key: string
          p_organization_id: string
          p_reason: string
          p_transaction_id: string
        }
        Returns: Json
      }
      cancel_lease_activation: {
        Args: { p_organization_id: string; p_schedule_id: string }
        Returns: Json
      }
      carry_forward_lease_renewal_billing: {
        Args: {
          p_expected_billing_rule_id: string
          p_idempotency_key: string
          p_lease_id: string
          p_organization_id: string
          p_term_id: string
        }
        Returns: string
      }
      change_lease_price: {
        Args: {
          p_change_renewal: boolean
          p_from_month: string
          p_idempotency_key: string
          p_lease_id: string
          p_organization_id: string
          p_parking: number
          p_rent: number
        }
        Returns: Json
      }
      change_tenant_rent_receipt_date: {
        Args: {
          p_corrected_date: string
          p_idempotency_key: string
          p_invoice_id: string
          p_organization_id: string
          p_original_date: string
          p_payment_id: string
        }
        Returns: string
      }
      clear_finance_entry_flag: {
        Args: {
          p_actual_date: string
          p_flag_id: string
          p_organization_id: string
        }
        Returns: undefined
      }
      close_owner_month: {
        Args: {
          p_close_reason: string
          p_currency: Database["public"]["Enums"]["currency_code"]
          p_idempotency_key: string
          p_month_start: string
          p_organization_id: string
          p_owner_person_id: string
          p_property_id: string
        }
        Returns: Json
      }
      commit_generic_import_run: {
        Args: { p_import_run_id: string; p_organization_id: string }
        Returns: Json
      }
      commit_generic_import_run_internal: {
        Args: { p_import_run_id: string; p_organization_id: string }
        Returns: Json
      }
      commit_ips_cutover_batch: {
        Args: {
          p_batch_id: string
          p_idempotency_key: string
          p_organization_id: string
          p_signoff_reason: string
        }
        Returns: Json
      }
      commit_unit_import_run: {
        Args: { p_import_run_id: string; p_organization_id: string }
        Returns: Json
      }
      confirm_deposit_rent_custody: {
        Args: {
          p_custodian: string
          p_date: string
          p_deposit: string
          p_evidence: string
          p_expected_held: number
          p_key: string
          p_liability_account: string
          p_org: string
          p_owner: string
        }
        Returns: string
      }
      confirm_owner_collected_rent: {
        Args: {
          p_allocations: Json
          p_amount: number
          p_confirmed_date: string
          p_idempotency_key: string
          p_invoice_id: string
          p_organization_id: string
          p_reference: string
        }
        Returns: string
      }
      confirm_owner_collected_rent_branch106: {
        Args: {
          p_allocations: Json
          p_amount: number
          p_confirmed_date: string
          p_idempotency_key: string
          p_invoice_id: string
          p_organization_id: string
          p_reference: string
        }
        Returns: string
      }
      confirm_owner_collected_rent_internal: {
        Args: {
          p_allocations: Json
          p_amount: number
          p_confirmed_date: string
          p_idempotency_key: string
          p_invoice_id: string
          p_organization_id: string
          p_reference: string
        }
        Returns: string
      }
      confirm_paid_lease_rent: {
        Args: { p_invoice: string; p_org: string; p_token: string }
        Returns: Json
      }
      continue_lease_month_to_month: {
        Args: {
          p_expected_billing_rule_id: string
          p_expected_fee_mode: string
          p_expected_fee_value: number
          p_expected_rent_amount: number
          p_expected_term_id: string
          p_idempotency_key: string
          p_lease_id: string
          p_organization_id: string
        }
        Returns: string
      }
      correct_authoritative_lease_term: {
        Args: {
          p_end_date: string
          p_idempotency_key: string
          p_lease_id: string
          p_organization_id: string
          p_payment_frequency: string
          p_rent_amount: number
          p_rent_currency: Database["public"]["Enums"]["currency_code"]
          p_rent_due_day: number
          p_start_date: string
          p_status: string
          p_term_id: string
        }
        Returns: string
      }
      correct_fee_payment_date: {
        Args: {
          p_allocation_id: string
          p_idempotency_key: string
          p_organization_id: string
          p_payment_date: string
          p_preview_hash: string
          p_reason: string
        }
        Returns: Json
      }
      correct_historical_rent:
        | {
            Args: {
              p_corrected_due_day: number
              p_corrected_rent_amount: number
              p_idempotency_key: string
              p_invoice_id: string
              p_organization_id: string
              p_preview_hash: string
              p_reason: string
            }
            Returns: Json
          }
        | {
            Args: {
              p_corrected_due_day: number
              p_corrected_management_fee_amount: number
              p_corrected_rent_amount: number
              p_idempotency_key: string
              p_invoice_id: string
              p_organization_id: string
              p_preview_hash: string
              p_reason: string
            }
            Returns: Json
          }
      correct_lease_deposit_event: {
        Args: {
          p_event_id: string
          p_idempotency_key: string
          p_liability_account_id: string
          p_new_amount: number
          p_new_event_date: string
          p_new_event_type: string
          p_new_reference: string
          p_organization_id: string
          p_reason: string
        }
        Returns: Json
      }
      correct_owner_balance_adjustment: {
        Args: {
          p_adjustment_date: string
          p_adjustment_id: string
          p_idempotency_key: string
          p_organization_id: string
          p_reason: string
          p_signed_amount: number
        }
        Returns: Json
      }
      correct_owner_contribution: {
        Args: {
          p_amount: number
          p_cash_event_id: string
          p_event_date: string
          p_idempotency_key: string
          p_organization_id: string
          p_reason: string
          p_reference: string
        }
        Returns: Json
      }
      correct_owner_distribution: {
        Args: {
          p_amount: number
          p_distribution_date: string
          p_idempotency_key: string
          p_organization_id: string
          p_reason: string
          p_reference: string
          p_withdrawal_id: string
        }
        Returns: Json
      }
      correct_owner_distribution_date: {
        Args: {
          p_distribution_date: string
          p_idempotency_key: string
          p_organization_id: string
          p_reason: string
          p_withdrawal_id: string
        }
        Returns: Json
      }
      correct_pending_expense_deduction_date: {
        Args: {
          p_allocation_id: string
          p_amount: number
          p_idempotency_key: string
          p_new_date: string
          p_organization_id: string
          p_original_date: string
          p_owner_person_id: string
          p_property_id: string
          p_reason: string
        }
        Returns: Json
      }
      correct_preopening_move_out: {
        Args: {
          p_expected_date: string
          p_flag_id: string
          p_new_date: string
          p_organization_id: string
          p_reason: string
        }
        Returns: string
      }
      correct_rent_payment: {
        Args: {
          p_amount: number
          p_corrected_date: string
          p_idempotency_key: string
          p_invoice_id: string
          p_organization_id: string
          p_original_amount: number
          p_original_date: string
          p_original_reference: string
          p_payment_id: string
          p_reference: string
          p_route: string
        }
        Returns: string
      }
      correct_tenant_invoice: {
        Args: {
          p_action: string
          p_idempotency_key: string
          p_invoice_id: string
          p_organization_id: string
          p_reason: string
          p_target_invoice_line_id: string
        }
        Returns: Json
      }
      correct_unpaid_rent_bill_collection_route: {
        Args: {
          p_expected_route: string
          p_idempotency_key: string
          p_invoice_id: string
          p_new_route: string
          p_organization_id: string
          p_reason: string
        }
        Returns: Json
      }
      create_asset_photo: {
        Args: {
          p_caption?: string
          p_file_name: string
          p_is_cover?: boolean
          p_mime_type: string
          p_organization_id: string
          p_property_id: string
          p_size_bytes: number
          p_storage_path: string
          p_taken_at?: string
          p_unit_id: string
        }
        Returns: string
      }
      create_authoritative_lease_term: {
        Args: {
          p_end_date: string
          p_idempotency_key: string
          p_lease_id: string
          p_organization_id: string
          p_payment_frequency: string
          p_rent_amount: number
          p_rent_currency: Database["public"]["Enums"]["currency_code"]
          p_rent_due_day: number
          p_start_date: string
          p_status: string
          p_supersedes_term_id: string
        }
        Returns: string
      }
      create_document: {
        Args: {
          p_activity_action?: string
          p_activity_entity_id?: string
          p_activity_entity_type?: string
          p_activity_new_values?: Json
          p_category: string
          p_content_sha256: string
          p_file_name: string
          p_lease_id?: string
          p_ledger_entry_id?: string
          p_mime_type: string
          p_organization_id: string
          p_property_id: string
          p_size_bytes: number
          p_storage_path: string
          p_task_id?: string
          p_tenant_request_id?: string
          p_timeline_event_id?: string
          p_unit_id?: string
        }
        Returns: string
      }
      create_finance_account: {
        Args: {
          p_account_class: string
          p_account_number: string
          p_account_subtype: string
          p_description: string
          p_display_name: string
          p_organization_id: string
          p_parent_account_id: string
          p_property_id: string
          p_use_for_lease_charges: boolean
          p_use_for_lease_credits: boolean
          p_use_for_lease_deposits: boolean
        }
        Returns: string
      }
      create_finance_category: {
        Args: {
          p_display_label: string
          p_namespace: string
          p_organization_id: string
          p_reporting_group: string
        }
        Returns: string
      }
      create_financial_reconciliation_source: {
        Args: {
          p_code: string
          p_currency: Database["public"]["Enums"]["currency_code"]
          p_display_name: string
          p_masked_reference?: string
          p_organization_id: string
          p_property_id?: string
          p_scope_kind: string
          p_source_kind: string
        }
        Returns: string
      }
      create_lease_with_billing_rules: {
        Args: {
          p_billing_rule: Json
          p_deposit_amount: number
          p_deposit_currency: Database["public"]["Enums"]["currency_code"]
          p_idempotency_key: string
          p_lease_end_date: string
          p_lease_start_date: string
          p_lease_status: string
          p_organization_id: string
          p_payment_frequency: string
          p_primary_tenant_person_id: string
          p_property_id: string
          p_relationship_payload: Json
          p_rent_amount: number
          p_rent_currency: Database["public"]["Enums"]["currency_code"]
          p_rent_due_day: number
          p_term_status: string
          p_unit_id: string
        }
        Returns: Json
      }
      create_lease_with_deposit_receipt: {
        Args: {
          p_billing_rule: Json
          p_deposit_amount: number
          p_deposit_currency: Database["public"]["Enums"]["currency_code"]
          p_deposit_received: boolean
          p_deposit_received_amount: number
          p_deposit_received_on: string
          p_idempotency_key: string
          p_lease_end_date: string
          p_lease_start_date: string
          p_lease_status: string
          p_organization_id: string
          p_payment_frequency: string
          p_primary_tenant_person_id: string
          p_property_id: string
          p_relationship_payload: Json
          p_rent_amount: number
          p_rent_currency: Database["public"]["Enums"]["currency_code"]
          p_rent_due_day: number
          p_term_status: string
          p_unit_id: string
        }
        Returns: Json
      }
      create_lease_with_relationships: {
        Args: {
          p_deposit_amount: number
          p_deposit_currency: Database["public"]["Enums"]["currency_code"]
          p_idempotency_key: string
          p_lease_end_date: string
          p_lease_start_date: string
          p_lease_status: string
          p_organization_id: string
          p_payment_frequency: string
          p_primary_tenant_person_id: string
          p_property_id: string
          p_relationship_payload: Json
          p_rent_amount: number
          p_rent_currency: Database["public"]["Enums"]["currency_code"]
          p_rent_due_day: number
          p_term_status: string
          p_unit_id: string
        }
        Returns: Json
      }
      create_maintenance_task: {
        Args: {
          p_assignee_person_id?: string
          p_branch_id?: string
          p_category: string
          p_checklist: Json
          p_cost_estimate_amount: number
          p_cost_estimate_currency: Database["public"]["Enums"]["currency_code"]
          p_description: string
          p_due_date: string
          p_due_time: string
          p_organization_id: string
          p_priority: string
          p_property_id: string
          p_recurrence_frequency: string
          p_reminder_date: string
          p_reminder_time: string
          p_status: string
          p_title: string
          p_unit_id: string
          p_vendor_person_id: string
        }
        Returns: string
      }
      create_manual_tenant_charge: {
        Args: {
          p_amount: number
          p_billing_period_start: string
          p_charge_type: string
          p_description: string
          p_due_date: string
          p_idempotency_key: string
          p_lease_id: string
          p_organization_id: string
        }
        Returns: Json
      }
      create_manual_tenant_charge_with_account: {
        Args: {
          p_amount: number
          p_billing_period_start: string
          p_category_account_id: string
          p_description: string
          p_due_date: string
          p_idempotency_key: string
          p_lease_id: string
          p_organization_id: string
        }
        Returns: Json
      }
      create_organization_branch: {
        Args: {
          p_address: string
          p_code: string
          p_name: string
          p_organization_id: string
        }
        Returns: string
      }
      create_organization_invitation:
        | {
            Args: {
              p_branch_id: string
              p_email: string
              p_organization_id: string
              p_person_id: string
              p_role: string
            }
            Returns: string
          }
        | {
            Args: {
              p_branch_id: string
              p_custom_role_id: string
              p_email: string
              p_organization_id: string
              p_person_id: string
              p_role_kind: string
            }
            Returns: string
          }
      create_organization_role: {
        Args: { p_name: string; p_organization_id: string }
        Returns: string
      }
      create_organization_team: {
        Args: {
          p_branch_id: string
          p_manager_person_id: string
          p_name: string
          p_organization_id: string
        }
        Returns: string
      }
      create_person:
        | {
            Args: {
              p_display_name: string
              p_legal_name: string
              p_notes: string
              p_organization_id: string
              p_party_type: string
              p_primary_email: string
              p_primary_phone: string
              p_roles: string[]
              p_tax_identifier: string
            }
            Returns: string
          }
        | {
            Args: {
              p_branch_id: string
              p_display_name: string
              p_legal_name: string
              p_notes: string
              p_organization_id: string
              p_party_type: string
              p_primary_email: string
              p_primary_phone: string
              p_roles: string[]
              p_tax_identifier: string
            }
            Returns: string
          }
        | {
            Args: {
              p_display_name: string
              p_legal_name: string
              p_notes: string
              p_organization_id: string
              p_party_type: string
              p_passport_expiry_date: string
              p_passport_number: string
              p_primary_email: string
              p_primary_phone: string
              p_roles: string[]
              p_tax_identifier: string
              p_visa_expiry_date: string
            }
            Returns: string
          }
        | {
            Args: {
              p_branch_id: string
              p_display_name: string
              p_legal_name: string
              p_notes: string
              p_organization_id: string
              p_party_type: string
              p_passport_expiry_date: string
              p_passport_number: string
              p_primary_email: string
              p_primary_phone: string
              p_roles: string[]
              p_tax_identifier: string
              p_visa_expiry_date: string
            }
            Returns: string
          }
      create_person_branch_relationship: {
        Args: {
          p_branch_id: string
          p_organization_id: string
          p_person_id: string
        }
        Returns: string
      }
      create_petty_cash_account: {
        Args: {
          p_account_number: string
          p_custodian_person_id?: string
          p_float_amount: number
          p_name: string
          p_organization_id: string
        }
        Returns: string
      }
      create_petty_cash_entry: {
        Args: {
          p_account_id: string
          p_amount: number
          p_category: string
          p_clear_date: string
          p_company_loss_amount?: number
          p_counterparty_person_id?: string
          p_description: string
          p_economic_scope?: string
          p_entry_kind: string
          p_idempotency_key?: string
          p_invoice_date: string
          p_organization_id: string
          p_owner_bill_status?: string
          p_owner_reimbursable_amount?: number
          p_owner_reimbursed_amount?: number
          p_period_id: string
          p_property_id: string
          p_receipt_reference?: string
          p_remark?: string
          p_status: string
          p_supplier: string
          p_unit_id: string
        }
        Returns: string
      }
      create_property:
        | {
            Args: {
              p_acquisition_date: string
              p_address: string
              p_branch_id: string
              p_code: string
              p_name: string
              p_notes: string
              p_organization_id: string
              p_owner: string
              p_owner_ownership_percent: number
              p_owner_person_id: string
              p_owner_started_on: string
              p_property_type: string
              p_status: string
            }
            Returns: string
          }
        | {
            Args: {
              p_acquisition_date: string
              p_address: string
              p_code: string
              p_name: string
              p_notes: string
              p_organization_id: string
              p_owner: string
              p_owner_ownership_percent?: number
              p_owner_person_id?: string
              p_owner_started_on?: string
              p_property_type: string
              p_status: string
            }
            Returns: string
          }
      create_property_lease: {
        Args: {
          p_deposit_amount: number
          p_deposit_currency: Database["public"]["Enums"]["currency_code"]
          p_idempotency_key: string
          p_lease_end_date: string
          p_lease_start_date: string
          p_lease_status: string
          p_organization_id: string
          p_payment_frequency: string
          p_primary_tenant_person_id: string
          p_property_id: string
          p_rent_amount: number
          p_rent_currency: Database["public"]["Enums"]["currency_code"]
          p_rent_due_day: number
          p_term_status: string
        }
        Returns: Json
      }
      create_property_minimal:
        | {
            Args: {
              p_address: string
              p_branch_id: string
              p_code: string
              p_idempotency_key: string
              p_name: string
              p_organization_id: string
              p_owner_ownership_percent: number
              p_owner_person_id: string
              p_owner_started_on: string
              p_property_type: string
              p_registered_date: string
            }
            Returns: string
          }
        | {
            Args: {
              p_address: string
              p_code: string
              p_idempotency_key: string
              p_name: string
              p_organization_id: string
              p_owner_ownership_percent?: number
              p_owner_person_id?: string
              p_owner_started_on?: string
              p_property_type: string
              p_registered_date: string
            }
            Returns: string
          }
      create_rent_policy_draft: {
        Args: {
          p_effective_from: string
          p_idempotency_key: string
          p_organization_id: string
        }
        Returns: string
      }
      create_simplified_unit_lease: {
        Args: {
          p_deposit_amount: number
          p_deposit_currency: Database["public"]["Enums"]["currency_code"]
          p_idempotency_key: string
          p_lease_end_date: string
          p_lease_start_date: string
          p_lease_status: string
          p_organization_id: string
          p_payment_frequency: string
          p_primary_tenant_person_id: string
          p_property_id: string
          p_relationship_payload: Json
          p_rent_amount: number
          p_rent_currency: Database["public"]["Enums"]["currency_code"]
          p_rent_due_day: number
          p_term_status: string
          p_unit_id: string
        }
        Returns: Json
      }
      create_timeline_event: {
        Args: {
          p_cost_amount: number
          p_cost_currency: Database["public"]["Enums"]["currency_code"]
          p_description: string
          p_event_date: string
          p_event_type: Database["public"]["Enums"]["timeline_event_type"]
          p_organization_id: string
          p_property_id: string
          p_title: string
          p_unit_id: string
        }
        Returns: string
      }
      create_unit:
        | {
            Args: {
              p_bathroom_count: number
              p_bedroom_count: number
              p_floor: string
              p_organization_id: string
              p_property_id: string
              p_size_sqm: number
              p_status: string
              p_unit_number: string
            }
            Returns: string
          }
        | {
            Args: {
              p_bathroom_count: number
              p_bedroom_count: number
              p_floor: string
              p_idempotency_key: string
              p_organization_id: string
              p_property_id: string
              p_size_sqm: number
              p_status: string
              p_unit_number: string
            }
            Returns: string
          }
        | {
            Args: {
              p_floor: string
              p_organization_id: string
              p_property_id: string
              p_size_sqm: number
              p_status: string
              p_unit_number: string
            }
            Returns: string
          }
      duplicate_organization_role: {
        Args: { p_name: string; p_organization_id: string; p_role_id: string }
        Returns: string
      }
      execute_assigned_maintenance_task: {
        Args: {
          p_action: string
          p_blocked_reason?: string
          p_checklist_completed?: boolean
          p_checklist_item_id?: string
          p_organization_id: string
          p_task_id: string
        }
        Returns: string
      }
      execute_coordinated_maintenance_task: {
        Args: {
          p_action: string
          p_note?: string
          p_organization_id: string
          p_task_id: string
        }
        Returns: string
      }
      execute_deposit_rent_journal: {
        Args: {
          p_key: string
          p_lease: string
          p_org: string
          p_payload_hash: string
          p_token: string
        }
        Returns: Json
      }
      execute_maintenance_automation_run: {
        Args: { p_run_id: string }
        Returns: Json
      }
      fingerprint_document_content: {
        Args: {
          p_content_sha256: string
          p_document_id: string
          p_organization_id: string
        }
        Returns: string
      }
      finish_paid_cost_evidence_cleanup: {
        Args: { p_organization_id: string; p_storage_path: string }
        Returns: boolean
      }
      finish_tenant_commercial_document_cleanup: {
        Args: {
          p_cleanup_claim_id: string
          p_organization_id: string
          p_source_id: string
          p_source_kind: string
          p_storage_object_id: string
          p_storage_object_version: string
          p_storage_path: string
        }
        Returns: boolean
      }
      flag_finance_entry_not_clear: {
        Args: {
          p_day_unknown: boolean
          p_note: string
          p_organization_id: string
          p_source_id: string
          p_source_type: string
        }
        Returns: string
      }
      generate_current_lease_rent: {
        Args: { p_lease_id: string; p_organization_id: string }
        Returns: Json
      }
      generate_owner_balance_period: {
        Args: {
          p_currency: Database["public"]["Enums"]["currency_code"]
          p_idempotency_key: string
          p_month_start: string
          p_organization_id: string
          p_owner_person_id: string
          p_property_id: string
        }
        Returns: Json
      }
      get_deposit_rent_journal: {
        Args: { p_lease: string; p_org: string }
        Returns: Json
      }
      get_deposit_rent_report_sources: {
        Args: {
          p_end: string
          p_org: string
          p_properties: string[]
          p_unit?: string
        }
        Returns: Json
      }
      get_deposit_statement_source: {
        Args: {
          p_application_id: string
          p_organization_id: string
          p_owner_person_id: string
          p_property_id: string
          p_source_fingerprint: string
        }
        Returns: Json
      }
      get_expense_submission_evidence: {
        Args: { p_organization_id: string; p_submission_ids: string[] }
        Returns: {
          document_id: string
          file_name: string
          mime_type: string
          size_bytes: number
          storage_path: string
          submission_id: string
        }[]
      }
      get_expense_transaction_child_links: {
        Args: { p_organization_id: string; p_submission_ids: string[] }
        Returns: {
          submission_id: string
          transaction_id: string
        }[]
      }
      get_expense_transaction_history: {
        Args: { p_organization_id: string; p_transaction_id: string }
        Returns: Json
      }
      get_finance_account_activity_authorities: {
        Args: {
          p_account_id: string
          p_organization_id: string
          p_period_end: string
          p_period_start: string
          p_property_id: string
        }
        Returns: {
          authority_id: string
          authority_kind: string
          event_key: string
          event_matches: boolean
          valid_from: string
          valid_to: string
        }[]
      }
      get_finance_categories: {
        Args: {
          p_include_archived?: boolean
          p_namespace: string
          p_organization_id: string
        }
        Returns: {
          archived_at: string
          code: string
          display_label: string
          id: string
          is_active: boolean
          is_default: boolean
          namespace: string
          normalized_label: string
          organization_id: string
          reporting_group: string
          sort_order: number
        }[]
      }
      get_finance_expense_scoped_summary: {
        Args: {
          p_expense_type?: string
          p_invoice_before: string
          p_invoice_from: string
          p_organization_id: string
          p_property_id?: string
          p_query?: string
          p_status?: string
          p_today: string
          p_unit_id?: string
        }
        Returns: {
          approved_count: number
          draft_count: number
          overdue_count: number
          posted_total: number
          unposted_total: number
        }[]
      }
      get_finance_expense_workflow_summary: {
        Args: {
          p_invoice_before: string
          p_invoice_from: string
          p_organization_id: string
          p_property_id: string
          p_query: string
          p_status: string
          p_today: string
          p_unit_id: string
        }
        Returns: {
          approved_count: number
          draft_count: number
          overdue_count: number
          posted_total: number
          unposted_total: number
        }[]
      }
      get_finance_income_workflow_summary: {
        Args: {
          p_due_before: string
          p_due_from: string
          p_organization_id: string
          p_property_id: string
          p_query: string
          p_status: string
          p_today: string
          p_unit_id: string
        }
        Returns: {
          open_count: number
          overdue_count: number
          receivable_total: number
          received_total: number
          unposted_count: number
        }[]
      }
      get_finance_read_context: {
        Args: { p_organization_id: string; p_requested_property_id?: string }
        Returns: Json
      }
      get_finance_submission_actor_labels: {
        Args: { p_organization_id: string; p_user_ids: string[] }
        Returns: {
          label: string
          user_id: string
        }[]
      }
      get_financial_report_context: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      get_financial_write_context: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      get_first_owner_payout_date: {
        Args: {
          p_amount: number
          p_currency: Database["public"]["Enums"]["currency_code"]
          p_month: string
          p_organization_id: string
          p_owner_person_id: string
          p_property_id: string
        }
        Returns: string
      }
      get_ips_cutover_batch: {
        Args: { p_batch_id: string; p_organization_id: string }
        Returns: Json
      }
      get_ips_cutover_readiness: {
        Args: { p_batch_id: string; p_organization_id: string }
        Returns: Json
      }
      get_ips_setup_readiness: {
        Args: {
          p_effective_date: string
          p_lease_id: string
          p_organization_id: string
          p_property_id: string
          p_unit_id: string
        }
        Returns: Json
      }
      get_lease_read_context: {
        Args: { p_lease_ids?: string[]; p_organization_id: string }
        Returns: Json
      }
      get_lease_rent_business_date: {
        Args: { p_organization_id: string }
        Returns: string
      }
      get_leases_with_effective_rent: {
        Args: { p_effective_date: string; p_organization_id: string }
        Returns: {
          archived_at: string
          deposit_amount: number
          deposit_currency: Database["public"]["Enums"]["currency_code"]
          id: string
          lease_end_date: string
          lease_start_date: string
          monthly_rent_amount: number
          monthly_rent_currency: Database["public"]["Enums"]["currency_code"]
          primary_tenant_person_id: string
          property_id: string
          status: string
          tenant_name: string
          unit_id: string
        }[]
      }
      get_legacy_expense_history: {
        Args: { p_organization_id: string; p_submission_id: string }
        Returns: Json
      }
      get_local_deposit_rent_candidates: {
        Args: { p_lease_id: string; p_organization_id: string }
        Returns: Json
      }
      get_local_lease_deposit_report_snapshot: {
        Args: {
          p_organization_id: string
          p_period_end: string
          p_period_start: string
          p_property_ids: string[]
          p_unit_id?: string
        }
        Returns: Json
      }
      get_maintenance_cost_status_history: {
        Args: { p_organization_id: string; p_task_ids: string[] }
        Returns: {
          review_reason: string
          status: string
          submission_id: string
          submitted_at: string
          task_id: string
        }[]
      }
      get_maintenance_cost_statuses: {
        Args: { p_organization_id: string; p_task_ids: string[] }
        Returns: {
          review_reason: string
          status: string
          submission_id: string
          submitted_at: string
          task_id: string
        }[]
      }
      get_maintenance_execution_members: {
        Args: { p_organization_id: string }
        Returns: {
          branch_id: string
          person_id: string
        }[]
      }
      get_maintenance_notification_feed: {
        Args: { p_limit?: number; p_organization_id: string }
        Returns: {
          event_type: string
          href: string
          id: string
          scheduled_for: string
          status: string
          title: string
        }[]
      }
      get_maintenance_task_documents: {
        Args: { p_organization_id: string; p_task_ids: string[] }
        Returns: {
          category: string
          file_name: string
          id: string
          mime_type: string
          size_bytes: number
          storage_path: string
          task_id: string
          uploaded_at: string
        }[]
      }
      get_maintenance_task_labels: {
        Args: { p_organization_id: string; p_task_ids: string[] }
        Returns: {
          assignee_label: string
          property_label: string
          task_id: string
        }[]
      }
      get_maintenance_vendor_options: {
        Args: { p_organization_id: string }
        Returns: {
          id: string
          label: string
        }[]
      }
      get_organization_access_members: {
        Args: { p_organization_id: string }
        Returns: {
          branch_id: string
          email: string
          id: string
          person_id: string
          role: string
          user_id: string
        }[]
      }
      get_organization_branch_readiness: {
        Args: { p_organization_id: string }
        Returns: {
          active_branch_count: number
          conflicting_record_count: number
          ordinary_assignment_ready: boolean
          property_count: number
          scoped_property_count: number
          unscoped_property_count: number
        }[]
      }
      get_organization_invitation_for_acceptance: {
        Args: { p_invitation_id: string }
        Returns: {
          expires_at: string
          invitation_id: string
          invitation_status: string
          invited_role: string
          organization_name: string
          password_required: boolean
          scope_name: string
          staff_name: string
        }[]
      }
      get_organization_ordinary_access_activation: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      get_organization_roles: {
        Args: { p_organization_id: string }
        Returns: {
          assigned_user_count: number
          id: string
          name: string
          pending_invitation_count: number
          permission_keys: Database["public"]["Enums"]["organization_permission_key"][]
          status: string
          version: number
        }[]
      }
      get_overview_ledger_summary: {
        Args: {
          p_financial_start_date?: string
          p_large_expense_threshold: number
          p_organization_id: string
          p_property_id?: string
          p_recent_expense_before: string
          p_recent_expense_from: string
          p_window_before: string
          p_window_from: string
        }
        Returns: Json
      }
      get_owner_account_read_context: {
        Args: { p_organization_id: string; p_requested_property_id?: string }
        Returns: Json
      }
      get_owner_account_snapshot: {
        Args: {
          p_currency: Database["public"]["Enums"]["currency_code"]
          p_organization_id: string
          p_owner_person_id: string
          p_period_end: string
          p_period_start: string
          p_property_id: string
        }
        Returns: Json
      }
      get_owner_available_withdrawal: {
        Args: {
          p_as_of_date: string
          p_currency: Database["public"]["Enums"]["currency_code"]
          p_organization_id: string
          p_owner_person_id: string
          p_property_id: string
        }
        Returns: Json
      }
      get_owner_balance_ledger: {
        Args: {
          p_currency: Database["public"]["Enums"]["currency_code"]
          p_organization_id: string
          p_owner_person_id: string
          p_period_end: string
          p_period_start: string
          p_property_id: string
        }
        Returns: {
          available_withdrawal: string
          blocked_reason_code: string
          blocked_reason_detail: Json
          closing_amount: string
          component: Database["public"]["Enums"]["owner_balance_component"]
          input_hash: string
          input_watermark: string
          month_start: string
          movement_amount: string
          opening_amount: string
          period_id: string
          period_status: string
        }[]
      }
      get_owner_balance_source_ledger: {
        Args: {
          p_currency: Database["public"]["Enums"]["currency_code"]
          p_organization_id: string
          p_owner_person_id: string
          p_period_end: string
          p_period_start: string
          p_property_id: string
        }
        Returns: {
          allocated_gross_signed_amount: string
          allocation_basis: string
          allocation_set_id: string
          component: Database["public"]["Enums"]["owner_balance_component"]
          event_date: string
          gross_signed_amount: string
          movement_id: string
          ownership_percent_snapshot: string
          ownership_roster_hash: string
          reversal_of_allocation_set_id: string
          reversal_of_movement_id: string
          signed_amount: string
          source_fingerprint: string
          source_id: string
          source_line_id: string
          source_type: string
        }[]
      }
      get_owner_close_history: {
        Args: {
          p_currency: Database["public"]["Enums"]["currency_code"]
          p_month_start: string
          p_organization_id: string
          p_owner_person_id: string
          p_property_id: string
        }
        Returns: Json
      }
      get_owner_close_readiness: {
        Args: {
          p_currency: Database["public"]["Enums"]["currency_code"]
          p_month_start: string
          p_organization_id: string
          p_owner_person_id: string
          p_property_id: string
        }
        Returns: Json
      }
      get_owner_event_allocation_queue: {
        Args: {
          p_currency: Database["public"]["Enums"]["currency_code"]
          p_organization_id: string
          p_period_end: string
          p_period_start: string
          p_property_id: string
        }
        Returns: {
          allocation_set_id: string
          allocation_state: string
          event_date: string
          gross_signed_amount: string
          remediation_code: string
          remediation_detail: Json
          source_id: string
          source_line_id: string
          source_type: string
        }[]
      }
      get_owner_opening_roster_scope: {
        Args: {
          p_cutover_date: string
          p_organization_id: string
          p_property_id?: string
        }
        Returns: Json
      }
      get_owner_profit_loss_events_page: {
        Args: {
          p_after_recognized_on: string
          p_after_source_id: string
          p_after_source_type: string
          p_currency: Database["public"]["Enums"]["currency_code"]
          p_organization_id: string
          p_page_size: number
          p_period_end: string
          p_period_start: string
          p_property_id: string
        }
        Returns: {
          category_code: string
          category_id: string
          category_label: string
          category_reporting_group: string
          contract_version: string
          currency: Database["public"]["Enums"]["currency_code"]
          cursor_recognized_on: string
          cursor_source_id: string
          cursor_source_type: string
          description: string
          economic_class: string
          event_key: string
          is_reversal: boolean
          lease_id: string
          organization_id: string
          period_start: string
          property_id: string
          recognition_basis: string
          recognized_on: string
          reversal_of_id: string
          reversal_source_type: string
          signed_amount: number
          source_id: string
          source_parent_id: string
          source_parent_type: string
          source_type: string
          unit_id: string
        }[]
      }
      get_owner_profit_loss_names: {
        Args: {
          p_event_keys: string[]
          p_organization_id: string
          p_property_id: string
        }
        Returns: {
          event_key: string
          party_name: string
        }[]
      }
      get_owner_roster_readiness: {
        Args: { p_cutover_date: string; p_organization_id: string }
        Returns: {
          active_owner_count: number
          boundary_date: string
          canonical_roster: string
          issue_code: string
          next_boundary_date: string
          organization_id: string
          ownership_percent_total: number
          ownership_roster_hash: string
          property_id: string
          property_owner_ids: string[]
          setup_path: string
        }[]
      }
      get_owner_statement_artifact_download: {
        Args: { p_artifact_id: string; p_organization_id: string }
        Returns: Json
      }
      get_owner_statement_artifact_object: {
        Args: {
          p_actor_id: string
          p_format: string
          p_organization_id: string
          p_publication_id: string
          p_storage_path: string
        }
        Returns: Json
      }
      get_owner_statement_months: {
        Args: { p_month: string; p_organization_id: string }
        Returns: {
          carried_forward_count: number
          closing_balance: number
          costs: number
          earlier_open_month: string
          entry_count: number
          management_fee: number
          not_clear_count: number
          opening_balance: number
          other_changes: number
          owner_name: string
          owner_person_id: string
          paid_later: number
          paid_to_owner: number
          property_id: string
          property_label: string
          published_at: string
          rent_collected: number
          rent_paid_to_owner: number
          unit_label: string
        }[]
      }
      get_owner_statement_publication: {
        Args: { p_organization_id: string; p_publication_id: string }
        Returns: Json
      }
      get_owner_statement_publications_for_series: {
        Args: { p_organization_id: string; p_owner_close_series_id: string }
        Returns: Json
      }
      get_owner_statement_readiness: {
        Args: { p_organization_id: string; p_owner_close_revision_id: string }
        Returns: Json
      }
      get_paid_cost_evidence_object:
        | {
            Args: {
              p_actor_id: string
              p_organization_id: string
              p_property_id: string
              p_storage_path: string
            }
            Returns: Json
          }
        | {
            Args: {
              p_actor_id: string
              p_organization_id: string
              p_property_id: string
              p_storage_path: string
              p_task_id: string
            }
            Returns: Json
          }
      get_paid_cost_submission_evidence: {
        Args: { p_organization_id: string; p_submission_ids: string[] }
        Returns: {
          content_sha256: string
          document_id: string
          file_name: string
          mime_type: string
          size_bytes: number
          storage_path: string
          submission_id: string
        }[]
      }
      get_pilot_manual_restart_status: { Args: never; Returns: Json }
      get_privileged_email_step_up_status: {
        Args: {
          p_organization_id: string
          p_session_id: string
          p_user_id: string
        }
        Returns: Json
      }
      get_property_cash_events_page: {
        Args: {
          p_after_event_date: string
          p_after_source_id: string
          p_after_source_type: string
          p_currency: Database["public"]["Enums"]["currency_code"]
          p_organization_id: string
          p_page_size: number
          p_period_end: string
          p_period_start: string
          p_property_id: string
        }
        Returns: {
          amount: number
          category_code: string
          contract_version: string
          currency: Database["public"]["Enums"]["currency_code"]
          cursor_event_date: string
          cursor_source_id: string
          cursor_source_type: string
          deposit_liability_effect: number
          description: string
          economic_class: string
          event_date: string
          event_key: string
          is_reversal: boolean
          lease_id: string
          ledger_entry_id: string
          management_fee_effect: number
          obligation_id: string
          obligation_type: string
          operating_cash_effect: number
          organization_id: string
          owner_cash_effect: number
          owner_person_id: string
          period_start: string
          property_id: string
          reconciliation_source_id: string
          reference: string
          resolution_reason: string
          resolution_state: string
          reversal_source_id: string
          reversal_source_type: string
          source_id: string
          source_parent_id: string
          source_parent_type: string
          source_type: string
          task_id: string
          tenant_person_id: string
          unit_id: string
          vendor_person_id: string
        }[]
      }
      get_rent_invoice_page: {
        Args: {
          p_due?: string
          p_lease_id?: string
          p_organization_id: string
          p_overdue_days?: number
          p_page?: number
          p_page_size?: number
          p_property_id?: string
          p_query?: string
          p_selected_invoice_id?: string
          p_sort?: string
          p_status?: string
          p_unit_id?: string
        }
        Returns: Json
      }
      get_report_documents_snapshot: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      get_report_profit_loss_events_page: {
        Args: {
          p_after_recognized_on: string
          p_after_source_id: string
          p_after_source_type: string
          p_currency: Database["public"]["Enums"]["currency_code"]
          p_organization_id: string
          p_page_size: number
          p_period_end: string
          p_period_start: string
          p_property_id: string
          p_rental_month: boolean
        }
        Returns: {
          category_code: string
          category_id: string
          category_label: string
          category_reporting_group: string
          contract_version: string
          currency: Database["public"]["Enums"]["currency_code"]
          cursor_recognized_on: string
          cursor_source_id: string
          cursor_source_type: string
          description: string
          economic_class: string
          event_key: string
          is_reversal: boolean
          lease_id: string
          organization_id: string
          period_start: string
          property_id: string
          recognition_basis: string
          recognized_on: string
          reversal_of_id: string
          reversal_source_type: string
          signed_amount: number
          source_id: string
          source_parent_id: string
          source_parent_type: string
          source_type: string
          unit_id: string
        }[]
      }
      get_retained_deposit_owner_credit_statement_source: {
        Args: {
          p_deposit_event_id: string
          p_organization_id: string
          p_owner_person_id: string
          p_property_id: string
          p_source_fingerprint: string
        }
        Returns: Json
      }
      get_scoped_current_rent_statuses: {
        Args: { p_lease_ids: string[]; p_organization_id: string }
        Returns: {
          billing_period_start: string
          invoice_id: string
          lease_id: string
          status: string
        }[]
      }
      get_scoped_lease_rent_readiness: {
        Args: {
          p_effective_date: string
          p_lease_id: string
          p_organization_id: string
        }
        Returns: {
          effective_date: string
          lease_id: string
          organization_id: string
          payment_frequency: string
          policy_id: string
          policy_version: number
          property_id: string
          readiness_status: string
          reason_code: string
          rent_amount: number
          rent_currency: Database["public"]["Enums"]["currency_code"]
          rent_due_day: number
          repair_context: Json
          term_id: string
          unit_id: string
        }[]
      }
      get_scoped_leases_with_effective_rent: {
        Args: { p_effective_date: string; p_organization_id: string }
        Returns: {
          archived_at: string
          deposit_amount: number
          deposit_currency: Database["public"]["Enums"]["currency_code"]
          id: string
          lease_end_date: string
          lease_start_date: string
          monthly_rent_amount: number
          monthly_rent_currency: Database["public"]["Enums"]["currency_code"]
          primary_tenant_person_id: string
          property_id: string
          status: string
          tenant_name: string
          unit_id: string
        }[]
      }
      get_tenant_commercial_document_artifact_download: {
        Args: { p_artifact_id: string; p_organization_id: string }
        Returns: {
          content_type: string
          document_number: string
          filename: string
          id: string
          publication_status: string
          renderer_version: string
          sha256: string
          size_bytes: number
          source_id: string
          source_kind: string
          source_state: string
          storage_path: string
        }[]
      }
      get_tenant_commercial_document_publication_source: {
        Args: {
          p_organization_id: string
          p_source_id: string
          p_source_kind: string
        }
        Returns: Json
      }
      list_fee_payment_date_candidates: {
        Args: { p_lease_id: string; p_organization_id: string }
        Returns: Json
      }
      list_open_finance_entry_flags: {
        Args: {
          p_month_start?: string
          p_organization_id: string
          p_property_id?: string
        }
        Returns: {
          amount: number
          booked_date: string
          created_at: string
          day_unknown: boolean
          entry_label: string
          id: string
          note: string
          open_id: string
          property_id: string
          property_label: string
          source_id: string
          source_type: string
          unit_id: string
          unit_label: string
        }[]
      }
      list_owner_months_without_payment: {
        Args: {
          p_organization_id: string
          p_owner_person_id: string
          p_property_id: string
        }
        Returns: {
          answer: string
          month_start: string
        }[]
      }
      list_paid_cost_evidence_orphans: {
        Args: { p_grace_seconds?: number }
        Returns: {
          created_at: string
          mime_type: string
          organization_id: string
          size_bytes: number
          storage_object_id: string
          storage_object_version: string
          storage_path: string
        }[]
      }
      mark_organization_invitation_delivery_failed: {
        Args: { p_error: string; p_invitation_id: string }
        Returns: string
      }
      mark_organization_invitation_sent: {
        Args: {
          p_auth_user_id: string
          p_delivery_method: string
          p_invitation_id: string
        }
        Returns: string
      }
      mark_privileged_email_step_up_failed: {
        Args: { p_challenge_id: string }
        Returns: boolean
      }
      mark_privileged_email_step_up_sent: {
        Args: { p_challenge_id: string }
        Returns: boolean
      }
      mark_tenant_commercial_document_publication_failed: {
        Args: {
          p_failure_reason: string
          p_organization_id: string
          p_source_id: string
          p_source_kind: string
        }
        Returns: string
      }
      open_next_petty_cash_period: {
        Args: {
          p_account_id: string
          p_advance_amount?: number
          p_organization_id: string
          p_period_id: string
        }
        Returns: string
      }
      post_expense_transaction: {
        Args: {
          p_currency: Database["public"]["Enums"]["currency_code"]
          p_expense_date: string
          p_external_payee_label: string
          p_idempotency_key: string
          p_lines: Json
          p_organization_id: string
          p_pay_from_account_id: string
          p_payee_person_id: string
          p_reference: string
          p_responsibility: string
          p_supporting_document_id: string
        }
        Returns: Json
      }
      post_petty_cash_entry: {
        Args: { p_entry_id: string; p_organization_id: string }
        Returns: string
      }
      post_pilot_bulk_rent: {
        Args: {
          p_items: Json
          p_month: string
          p_org: string
          p_property?: string
        }
        Returns: Json
      }
      prepare_deposit_rent_journal: {
        Args: {
          p_expected_snapshot: string
          p_lease: string
          p_org: string
          p_payload: Json
        }
        Returns: Json
      }
      prepare_pilot_owner_statement_draft: {
        Args: {
          p_idempotency_key: string
          p_month_start: string
          p_organization_id: string
          p_owner_person_id: string
          p_property_id: string
        }
        Returns: Json
      }
      prepare_privileged_email_step_up: {
        Args: {
          p_code_digest: string
          p_email_digest: string
          p_organization_id: string
          p_session_id: string
          p_user_id: string
        }
        Returns: {
          challenge_id: string
          expires_at: string
          resend_available_at: string
        }[]
      }
      preview_fee_payment_date_correction: {
        Args: {
          p_allocation_id: string
          p_organization_id: string
          p_payment_date: string
        }
        Returns: Json
      }
      preview_historical_rent_correction:
        | {
            Args: {
              p_corrected_due_day: number
              p_corrected_rent_amount: number
              p_invoice_id: string
              p_organization_id: string
            }
            Returns: Json
          }
        | {
            Args: {
              p_corrected_due_day: number
              p_corrected_management_fee_amount: number
              p_corrected_rent_amount: number
              p_invoice_id: string
              p_organization_id: string
            }
            Returns: Json
          }
      preview_owner_distribution_fee_recovery: {
        Args: {
          p_allocation_id: string
          p_distribution_date: string
          p_organization_id: string
          p_payment_date: string
          p_withdrawal_id: string
        }
        Returns: Json
      }
      preview_paid_lease_rent: {
        Args: { p_invoice: string; p_org: string }
        Returns: Json
      }
      preview_pilot_bulk_rent: {
        Args: {
          p_after?: string
          p_month: string
          p_org: string
          p_property?: string
        }
        Returns: Json
      }
      preview_retained_deposit_credit: {
        Args: { p_flag_id: string; p_organization_id: string }
        Returns: Json
      }
      process_due_lease_activations: {
        Args: {
          p_limit?: number
          p_organization_id: string
          p_through_date?: string
        }
        Returns: Json
      }
      provision_client_workspace: {
        Args: { p_admin_email: string; p_name: string; p_slug: string }
        Returns: {
          invitation_id: string
          invitation_status: string
          invited_email: string
          organization_id: string
          organization_name: string
          workspace_slug: string
        }[]
      }
      publish_owner_month_statement: {
        Args: {
          p_expected_closing: number
          p_month: string
          p_organization_id: string
          p_owner_person_id: string
          p_property_id: string
        }
        Returns: string
      }
      publish_owner_statement: {
        Args: {
          p_idempotency_key: string
          p_organization_id: string
          p_owner_close_revision_id: string
        }
        Returns: Json
      }
      publish_owner_statement_v2: {
        Args: {
          p_idempotency_key: string
          p_organization_id: string
          p_owner_close_revision_id: string
        }
        Returns: Json
      }
      record_auth_password_credential_proof: {
        Args: { p_auth_user_id: string; p_proof_method: string }
        Returns: string
      }
      record_completed_draft_lease: {
        Args: {
          p_effective_date: string
          p_expected_occupancy_id: string
          p_expected_status: string
          p_idempotency_key: string
          p_lease_id: string
          p_move_in_date: string
          p_organization_id: string
          p_reason: string
          p_scheduled_move_out_date: string
          p_transition: string
        }
        Returns: Json
      }
      record_current_lease_occupancy_evidence: {
        Args: {
          p_actual_move_in_date: string
          p_expected_occupancy_id: string
          p_lease_id: string
          p_organization_id: string
          p_reason: string
          p_scheduled_move_in_date: string
          p_scheduled_move_out_date: string
        }
        Returns: string
      }
      record_lease_deposit_event: {
        Args: {
          p_amount: number
          p_event_date: string
          p_event_type: string
          p_lease_deposit_id: string
          p_organization_id: string
          p_reference: string
        }
        Returns: string
      }
      record_lease_deposit_event_idempotent: {
        Args: {
          p_amount: number
          p_event_date: string
          p_event_type: string
          p_idempotency_key: string
          p_lease_deposit_id: string
          p_liability_account_id: string
          p_organization_id: string
          p_reference: string
        }
        Returns: string
      }
      record_lease_deposit_event_with_account: {
        Args: {
          p_amount: number
          p_event_date: string
          p_event_type: string
          p_lease_deposit_id: string
          p_liability_account_id: string
          p_organization_id: string
          p_reference: string
        }
        Returns: string
      }
      record_owner_balance_adjustment: {
        Args: {
          p_adjustment_date: string
          p_idempotency_key: string
          p_organization_id: string
          p_owner_person_id: string
          p_property_id: string
          p_reason: string
          p_signed_amount: number
        }
        Returns: Json
      }
      record_owner_balance_target: {
        Args: {
          p_adjustment_date: string
          p_expected_balance: string
          p_idempotency_key: string
          p_organization_id: string
          p_owner_person_id: string
          p_property_id: string
          p_reason: string
          p_target_balance: string
        }
        Returns: Json
      }
      record_owner_cash_event: {
        Args: {
          p_amount: number
          p_currency: Database["public"]["Enums"]["currency_code"]
          p_event_date: string
          p_event_type: string
          p_idempotency_key: string
          p_organization_id: string
          p_owner_person_id: string
          p_property_id: string
          p_reason: string
        }
        Returns: Json
      }
      record_owner_close_correction: {
        Args: {
          p_component: Database["public"]["Enums"]["owner_balance_component"]
          p_effective_date: string
          p_evidence_sha256: string
          p_idempotency_key: string
          p_organization_id: string
          p_owner_close_revision_id: string
          p_reason: string
          p_signed_amount: number
          p_source_reference: string
        }
        Returns: Json
      }
      record_owner_contribution: {
        Args: {
          p_amount: number
          p_currency: Database["public"]["Enums"]["currency_code"]
          p_event_date: string
          p_idempotency_key: string
          p_organization_id: string
          p_owner_person_id: string
          p_property_id: string
          p_reason: string
          p_unit_id?: string
        }
        Returns: Json
      }
      record_owner_distribution: {
        Args: {
          p_amount: number
          p_currency: Database["public"]["Enums"]["currency_code"]
          p_distribution_date: string
          p_idempotency_key: string
          p_organization_id: string
          p_owner_person_id: string
          p_property_id: string
          p_reference: string
        }
        Returns: Json
      }
      record_owner_invoice_payment: {
        Args: {
          p_amount: number
          p_idempotency_key: string
          p_organization_id: string
          p_owner_invoice_id: string
          p_received_date: string
          p_reference: string
        }
        Returns: string
      }
      record_owner_invoice_payment_branch106: {
        Args: {
          p_amount: number
          p_idempotency_key: string
          p_organization_id: string
          p_owner_invoice_id: string
          p_received_date: string
          p_reference: string
        }
        Returns: string
      }
      record_property_withdrawal: {
        Args: {
          p_amount: number
          p_idempotency_key: string
          p_organization_id: string
          p_property_id: string
          p_reference: string
          p_withdrawal_date: string
        }
        Returns: string
      }
      record_tenant_invoice_payment: {
        Args: {
          p_allocations: Json
          p_amount: number
          p_idempotency_key: string
          p_invoice_id: string
          p_organization_id: string
          p_received_date: string
          p_reconciliation_source_id: string
          p_reference: string
        }
        Returns: string
      }
      record_tenant_invoice_payment_branch106: {
        Args: {
          p_allocations: Json
          p_amount: number
          p_idempotency_key: string
          p_invoice_id: string
          p_organization_id: string
          p_received_date: string
          p_reconciliation_source_id: string
          p_reference: string
        }
        Returns: string
      }
      record_tenant_invoice_payment_internal: {
        Args: {
          p_allocations: Json
          p_amount: number
          p_idempotency_key: string
          p_invoice_id: string
          p_organization_id: string
          p_received_date: string
          p_reconciliation_source_id: string
          p_reference: string
        }
        Returns: string
      }
      record_tenant_invoice_payment_with_account: {
        Args: {
          p_allocations: Json
          p_amount: number
          p_idempotency_key: string
          p_invoice_id: string
          p_organization_id: string
          p_received_date: string
          p_receiving_account_id: string
          p_reference: string
        }
        Returns: string
      }
      recover_lease_rent_period: {
        Args: {
          p_billing_period_start: string
          p_lease_id: string
          p_organization_id: string
        }
        Returns: Json
      }
      recover_owner_distribution_fee_dates: {
        Args: {
          p_allocation_id: string
          p_distribution_date: string
          p_idempotency_key: string
          p_organization_id: string
          p_payment_date: string
          p_preview_hash: string
          p_reason: string
          p_withdrawal_id: string
        }
        Returns: Json
      }
      recover_rent_generation_exception: {
        Args: { p_exception_id: string; p_organization_id: string }
        Returns: Json
      }
      refresh_organization_invitation: {
        Args: { p_invitation_id: string }
        Returns: {
          email: string
          invitation_id: string
        }[]
      }
      register_owner_statement_artifact: {
        Args: {
          p_format: string
          p_idempotency_key: string
          p_organization_id: string
          p_publication_id: string
          p_sha256: string
          p_size_bytes: number
          p_storage_path: string
        }
        Returns: Json
      }
      register_owner_statement_artifact_verified: {
        Args: {
          p_actor_id: string
          p_content_type: string
          p_format: string
          p_idempotency_key: string
          p_organization_id: string
          p_publication_id: string
          p_sha256: string
          p_size_bytes: number
          p_storage_object_id: string
          p_storage_object_version: string
          p_storage_path: string
        }
        Returns: Json
      }
      register_paid_cost_evidence_verified:
        | {
            Args: {
              p_actor_id: string
              p_content_sha256: string
              p_content_type: string
              p_file_name: string
              p_idempotency_key: string
              p_organization_id: string
              p_property_id: string
              p_size_bytes: number
              p_storage_object_id: string
              p_storage_object_version: string
              p_storage_path: string
            }
            Returns: Json
          }
        | {
            Args: {
              p_actor_id: string
              p_content_sha256: string
              p_content_type: string
              p_file_name: string
              p_idempotency_key: string
              p_organization_id: string
              p_property_id: string
              p_size_bytes: number
              p_storage_object_id: string
              p_storage_object_version: string
              p_storage_path: string
              p_task_id: string
            }
            Returns: Json
          }
      register_tenant_commercial_document_artifact: {
        Args: {
          p_filename: string
          p_organization_id: string
          p_presentation_snapshot: Json
          p_renderer_version: string
          p_sha256: string
          p_size_bytes: number
          p_source_id: string
          p_source_kind: string
          p_storage_path: string
        }
        Returns: string
      }
      remove_organization_member_access: {
        Args: { p_member_id: string; p_organization_id: string }
        Returns: string
      }
      remove_owner_balance_adjustment: {
        Args: {
          p_adjustment_id: string
          p_idempotency_key: string
          p_organization_id: string
          p_reason: string
        }
        Returns: Json
      }
      renew_and_activate_draft_lease: {
        Args: {
          p_expected_occupancy_id: string
          p_expected_term_id: string
          p_idempotency_key: string
          p_lease_id: string
          p_move_in_date: string
          p_organization_id: string
          p_renewal_end_date: string
          p_rent_amount: number
        }
        Returns: Json
      }
      renew_lease_with_billing: {
        Args: {
          p_end_date: string
          p_expected_billing_rule_id: string
          p_idempotency_key: string
          p_lease_id: string
          p_organization_id: string
          p_payment_frequency: string
          p_rent_amount: number
          p_rent_currency: Database["public"]["Enums"]["currency_code"]
          p_rent_due_day: number
          p_start_date: string
          p_supersedes_term_id: string
        }
        Returns: string
      }
      reopen_owner_month: {
        Args: {
          p_idempotency_key: string
          p_organization_id: string
          p_owner_close_series_id: string
          p_reopen_reason: string
        }
        Returns: Json
      }
      replace_document: {
        Args: {
          p_category: string
          p_content_sha256: string
          p_document_id: string
          p_file_name: string
          p_lease_id?: string
          p_mime_type: string
          p_organization_id: string
          p_property_id: string
          p_size_bytes: number
          p_storage_path: string
          p_task_id?: string
          p_unit_id?: string
        }
        Returns: string
      }
      replace_expense_transaction: {
        Args: {
          p_currency: Database["public"]["Enums"]["currency_code"]
          p_expected_status: string
          p_expense_date: string
          p_external_payee_label: string
          p_idempotency_key: string
          p_lines: Json
          p_organization_id: string
          p_pay_from_account_id: string
          p_payee_person_id: string
          p_reason: string
          p_reference: string
          p_responsibility: string
          p_reversal_date: string
          p_supporting_document_id: string
          p_transaction_id: string
        }
        Returns: Json
      }
      replace_legacy_expense_submission: {
        Args: {
          p_currency: Database["public"]["Enums"]["currency_code"]
          p_expense_date: string
          p_external_payee_label: string
          p_idempotency_key: string
          p_lines: Json
          p_organization_id: string
          p_pay_from_account_id: string
          p_payee_person_id: string
          p_reason: string
          p_reference: string
          p_responsibility: string
          p_reversal_date: string
          p_submission_id: string
          p_supporting_document_id: string
        }
        Returns: Json
      }
      request_lease_activation: {
        Args: {
          p_activation_date: string
          p_expected_occupancy_id: string
          p_expected_status: string
          p_idempotency_key: string
          p_lease_id: string
          p_organization_id: string
        }
        Returns: Json
      }
      resolve_authoritative_lease_term: {
        Args: {
          p_effective_date: string
          p_lease_id: string
          p_organization_id: string
        }
        Returns: {
          blocker_code: string
          effective_range: unknown
          end_date: string
          lease_id: string
          organization_id: string
          payment_frequency: string
          property_id: string
          rent_amount: number
          rent_currency: Database["public"]["Enums"]["currency_code"]
          rent_due_day: number
          resolution_status: string
          start_date: string
          term_id: string
          term_sequence: number
          unit_id: string
        }[]
      }
      resolve_finance_category: {
        Args: {
          p_legacy_code: string
          p_namespace: string
          p_organization_id: string
        }
        Returns: {
          authority_kind: string
          canonical_code: string
          category_id: string
          display_label: string
          is_active: boolean
          namespace: string
          organization_id: string
          reporting_group: string
        }[]
      }
      resolve_lease_billing_term: {
        Args: {
          p_effective_date: string
          p_lease_id: string
          p_organization_id: string
        }
        Returns: {
          archived_at: string | null
          archived_by: string | null
          billing_recipient_kind: string | null
          billing_recipient_person_id: string | null
          charge_management_fee_when_active: boolean
          charge_through_lease_end: boolean
          collection_route: string | null
          confirmed_at: string
          confirmed_by: string
          created_at: string
          created_by: string | null
          effective_from: string
          effective_range: unknown
          effective_to: string
          final_period_prorated_amount: number | null
          first_period_prorated_amount: number | null
          full_management_fee_during_proration: boolean
          id: string
          lease_end_proration_rule: string
          lease_id: string
          lease_start_proration_rule: string
          management_fee_mode: string | null
          management_fee_value: number | null
          mid_period_rent_change_rule: string
          organization_id: string
          property_id: string
          renewed_from_billing_term_id: string | null
          rent_calculation_timezone: string
          rule_source: string
          short_month_due_day_rule: string
          superseded_at: string | null
          superseded_by: string | null
          supersedes_billing_term_id: string | null
          updated_at: string
          updated_by: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "lease_billing_terms"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      resolve_lease_rent_readiness: {
        Args: {
          p_effective_date: string
          p_lease_id: string
          p_organization_id: string
        }
        Returns: {
          effective_date: string
          lease_id: string
          organization_id: string
          payment_frequency: string
          policy_id: string
          policy_version: number
          property_id: string
          readiness_status: string
          reason_code: string
          rent_amount: number
          rent_currency: Database["public"]["Enums"]["currency_code"]
          rent_due_day: number
          repair_context: Json
          term_id: string
          unit_id: string
        }[]
      }
      restart_pilot_manual_billing: {
        Args: {
          p_expected_checkpoint_sha256: string
          p_expected_generation: number
          p_operation_id: string
        }
        Returns: Json
      }
      restore_document: {
        Args: { p_document_id: string; p_organization_id: string }
        Returns: string
      }
      restore_financial_reconciliation_source: {
        Args: { p_organization_id: string; p_source_id: string }
        Returns: string
      }
      restore_lease: {
        Args: { p_lease_id: string; p_organization_id: string }
        Returns: string
      }
      restore_maintenance_task: {
        Args: { p_organization_id: string; p_task_id: string }
        Returns: string
      }
      restore_organization_branch: {
        Args: { p_branch_id: string; p_organization_id: string }
        Returns: string
      }
      restore_organization_team: {
        Args: { p_organization_id: string; p_team_id: string }
        Returns: string
      }
      restore_person: {
        Args: { p_organization_id: string; p_person_id: string }
        Returns: string
      }
      restore_property: {
        Args: { p_organization_id: string; p_property_id: string }
        Returns: string
      }
      restore_timeline_event: {
        Args: { p_event_id: string; p_organization_id: string }
        Returns: string
      }
      restore_unit: {
        Args: { p_organization_id: string; p_unit_id: string }
        Returns: string
      }
      resume_client_workspace_invitation_exact: {
        Args: {
          p_expected_authorization_version: number
          p_expected_email: string
          p_expected_expires_at: string
          p_expected_name: string
          p_expected_slug: string
          p_invitation_id: string
          p_organization_id: string
        }
        Returns: {
          expires_at: string
          invitation_id: string
          organization_id: string
        }[]
      }
      resume_owner_statement_publication: {
        Args: {
          p_idempotency_key: string
          p_organization_id: string
          p_publication_id: string
        }
        Returns: Json
      }
      reverse_deposit_rent_application: {
        Args: {
          p_date: string
          p_key: string
          p_org: string
          p_original: string
          p_reason: string
        }
        Returns: string
      }
      reverse_expense: {
        Args: {
          p_idempotency_key: string
          p_organization_id: string
          p_reason: string
          p_reversal_date: string
          p_submission_id: string
        }
        Returns: Json
      }
      reverse_expense_transaction: {
        Args: {
          p_idempotency_key: string
          p_organization_id: string
          p_reason: string
          p_reversal_date: string
          p_transaction_id: string
        }
        Returns: Json
      }
      reverse_lease_deposit_event: {
        Args: {
          p_event_date: string
          p_event_id: string
          p_organization_id: string
          p_reference: string
        }
        Returns: string
      }
      reverse_owner_collection_confirmation: {
        Args: {
          p_confirmation_id: string
          p_idempotency_key: string
          p_organization_id: string
          p_reason: string
          p_reversal_date: string
        }
        Returns: string
      }
      reverse_owner_collection_confirmation_branch106: {
        Args: {
          p_confirmation_id: string
          p_idempotency_key: string
          p_organization_id: string
          p_reason: string
          p_reversal_date: string
        }
        Returns: string
      }
      reverse_owner_invoice_payment: {
        Args: {
          p_idempotency_key: string
          p_organization_id: string
          p_owner_payment_id: string
          p_reason: string
          p_reversal_date: string
        }
        Returns: Json
      }
      reverse_owner_invoice_payment_branch106: {
        Args: {
          p_idempotency_key: string
          p_organization_id: string
          p_owner_payment_id: string
          p_reason: string
          p_reversal_date: string
        }
        Returns: Json
      }
      reverse_property_withdrawal: {
        Args: {
          p_idempotency_key: string
          p_organization_id: string
          p_reason: string
          p_reversal_date: string
          p_withdrawal_id: string
        }
        Returns: Json
      }
      reverse_property_withdrawal_branch106: {
        Args: {
          p_idempotency_key: string
          p_organization_id: string
          p_reason: string
          p_reversal_date: string
          p_withdrawal_id: string
        }
        Returns: Json
      }
      reverse_rent_payment: {
        Args: {
          p_idempotency_key: string
          p_organization_id: string
          p_payment_id: string
          p_reason: string
          p_reversal_date: string
          p_route: string
        }
        Returns: string
      }
      reverse_tenant_invoice_payment: {
        Args: {
          p_idempotency_key: string
          p_organization_id: string
          p_payment_id: string
          p_reason: string
          p_reversal_date: string
        }
        Returns: string
      }
      reverse_tenant_invoice_payment_branch106: {
        Args: {
          p_idempotency_key: string
          p_organization_id: string
          p_payment_id: string
          p_reason: string
          p_reversal_date: string
        }
        Returns: string
      }
      review_expense: {
        Args: {
          p_decision: string
          p_idempotency_key: string
          p_organization_id: string
          p_reason: string
          p_reconciliation_source_id: string
          p_submission_id: string
        }
        Returns: Json
      }
      review_expense_transaction: {
        Args: {
          p_decision: string
          p_idempotency_key: string
          p_organization_id: string
          p_reason: string
          p_transaction_id: string
        }
        Returns: Json
      }
      review_expense_with_account: {
        Args: {
          p_decision: string
          p_idempotency_key: string
          p_organization_id: string
          p_pay_from_account_id: string
          p_reason: string
          p_submission_id: string
        }
        Returns: Json
      }
      review_maintenance_task_completion: {
        Args: {
          p_action: string
          p_organization_id: string
          p_review_note?: string
          p_task_id: string
        }
        Returns: string
      }
      review_owner_opening_balance: {
        Args: {
          p_decision: string
          p_idempotency_key: string
          p_organization_id: string
          p_request_id: string
          p_review_reason: string
        }
        Returns: Json
      }
      revoke_organization_invitation: {
        Args: { p_invitation_id: string }
        Returns: string
      }
      run_maintenance_automation: {
        Args: { p_limit?: number; p_run_at: string }
        Returns: Json
      }
      save_lease_billing_rules: {
        Args: {
          p_billing_rule: Json
          p_expected_current_billing_rule_id: string
          p_idempotency_key: string
          p_lease_id: string
          p_organization_id: string
        }
        Returns: Json
      }
      save_organization_role: {
        Args: {
          p_confirm_removals: boolean
          p_expected_version: number
          p_name: string
          p_organization_id: string
          p_permission_keys: Database["public"]["Enums"]["organization_permission_key"][]
          p_role_id: string
        }
        Returns: Json
      }
      schedule_authoritative_lease_term: {
        Args: {
          p_end_date: string
          p_idempotency_key: string
          p_lease_id: string
          p_organization_id: string
          p_payment_frequency: string
          p_rent_amount: number
          p_rent_currency: Database["public"]["Enums"]["currency_code"]
          p_rent_due_day: number
          p_start_date: string
          p_supersedes_term_id: string
        }
        Returns: string
      }
      set_asset_photo_cover: {
        Args: { p_organization_id: string; p_photo_id: string }
        Returns: string
      }
      set_finance_account_archived: {
        Args: {
          p_account_id: string
          p_archived: boolean
          p_organization_id: string
          p_replacement_account_id?: string
        }
        Returns: string
      }
      set_finance_category_archived: {
        Args: {
          p_archived: boolean
          p_category_id: string
          p_organization_id: string
        }
        Returns: string
      }
      set_financial_month_lock:
        | {
            Args: {
              p_branch_id: string
              p_locked: boolean
              p_month_start: string
              p_organization_id: string
              p_reason: string
            }
            Returns: string
          }
        | {
            Args: {
              p_locked: boolean
              p_month_start: string
              p_organization_id: string
              p_reason: string
            }
            Returns: string
          }
      set_lease_billing_term: {
        Args: {
          p_billing_recipient_kind: string
          p_billing_recipient_person_id: string
          p_charge_management_fee_when_active: boolean
          p_collection_route: string
          p_effective_from: string
          p_final_period_prorated_amount: number
          p_first_period_prorated_amount: number
          p_full_management_fee_during_proration: boolean
          p_idempotency_key: string
          p_lease_id: string
          p_management_fee_mode: string
          p_management_fee_value: number
          p_organization_id: string
          p_supersedes_billing_term_id: string
        }
        Returns: string
      }
      set_lease_monthly_extras: {
        Args: {
          p_lease_id: string
          p_minimum_management_fee: number
          p_monthly_parking_amount: number
          p_organization_id: string
        }
        Returns: string
      }
      set_pilot_rent_auto_posting: {
        Args: {
          p_enabled: boolean
          p_expected_updated_at: string
          p_organization_id: string
        }
        Returns: boolean
      }
      set_property_rental_structure: {
        Args: {
          p_organization_id: string
          p_property_id: string
          p_rental_structure: string
        }
        Returns: string
      }
      stage_client_workspace: {
        Args: { p_admin_email: string; p_name: string; p_slug: string }
        Returns: {
          invitation_id: string
          invitation_status: string
          invited_email: string
          organization_id: string
          organization_name: string
          workspace_slug: string
        }[]
      }
      stage_import_run_v1: {
        Args: {
          p_headers: Json
          p_import_type: string
          p_mapping: Json
          p_organization_id: string
          p_rows: Json
          p_source_file_name: string
          p_source_file_size: number
          p_source_mime_type: string
        }
        Returns: Json
      }
      stage_ips_cutover_batch: {
        Args: {
          p_authority_start_date: string
          p_data_owner: string
          p_idempotency_key: string
          p_manifest: Json
          p_organization_id: string
        }
        Returns: Json
      }
      submit_expense: {
        Args: {
          p_currency: Database["public"]["Enums"]["currency_code"]
          p_customer_category: string
          p_expense_date: string
          p_idempotency_key: string
          p_internal_cost_amount: number
          p_internal_markup_amount: number
          p_organization_id: string
          p_property_id: string
          p_reconciliation_source_id: string
          p_reference: string
          p_responsibility: string
          p_source_id: string
          p_source_type: string
          p_supporting_document_id: string
          p_tenant_invoice_id: string
          p_unit_id: string
          p_vendor_label: string
          p_vendor_person_id: string
        }
        Returns: Json
      }
      submit_expense_transaction: {
        Args: {
          p_currency: Database["public"]["Enums"]["currency_code"]
          p_expense_date: string
          p_external_payee_label: string
          p_idempotency_key: string
          p_lines: Json
          p_organization_id: string
          p_pay_from_account_id: string
          p_payee_person_id: string
          p_reference: string
          p_responsibility: string
          p_supporting_document_id: string
        }
        Returns: Json
      }
      submit_expense_with_accounts: {
        Args: {
          p_category_account_id: string
          p_currency: Database["public"]["Enums"]["currency_code"]
          p_expense_date: string
          p_idempotency_key: string
          p_internal_cost_amount: number
          p_internal_markup_amount: number
          p_organization_id: string
          p_pay_from_account_id: string
          p_property_id: string
          p_reference: string
          p_responsibility: string
          p_source_id: string
          p_source_type: string
          p_supporting_document_id: string
          p_tenant_invoice_id: string
          p_unit_id: string
          p_vendor_label: string
          p_vendor_person_id: string
        }
        Returns: Json
      }
      submit_maintenance_cost: {
        Args: {
          p_expense_date: string
          p_idempotency_key: string
          p_organization_id: string
          p_reference: string
          p_supporting_document_id: string
          p_task_id: string
        }
        Returns: Json
      }
      submit_owner_opening_balance: {
        Args: {
          p_amount: number
          p_component: Database["public"]["Enums"]["owner_balance_component"]
          p_currency: Database["public"]["Enums"]["currency_code"]
          p_effective_date: string
          p_evidence_sha256: string
          p_idempotency_key: string
          p_organization_id: string
          p_owner_person_id: string
          p_property_id: string
          p_reason: string
          p_resubmission_of_request_id: string
          p_source_reference: string
          p_supporting_document_id: string
        }
        Returns: Json
      }
      submit_owner_opening_balance_correction: {
        Args: {
          p_entry_id: string
          p_evidence_sha256: string
          p_idempotency_key: string
          p_organization_id: string
          p_reason: string
          p_replacement_amount: number
          p_resubmission_of_request_id: string
          p_source_reference: string
          p_supporting_document_id: string
        }
        Returns: Json
      }
      submit_owner_opening_balance_correction_with_document: {
        Args: {
          p_document_file_name: string
          p_document_mime_type: string
          p_document_size_bytes: number
          p_document_storage_path: string
          p_entry_id: string
          p_evidence_sha256: string
          p_idempotency_key: string
          p_organization_id: string
          p_reason: string
          p_replacement_amount: number
          p_resubmission_of_request_id: string
          p_source_reference: string
        }
        Returns: Json
      }
      submit_owner_opening_balance_with_document: {
        Args: {
          p_amount: number
          p_component: Database["public"]["Enums"]["owner_balance_component"]
          p_currency: Database["public"]["Enums"]["currency_code"]
          p_document_file_name: string
          p_document_mime_type: string
          p_document_size_bytes: number
          p_document_storage_path: string
          p_effective_date: string
          p_evidence_sha256: string
          p_idempotency_key: string
          p_organization_id: string
          p_owner_person_id: string
          p_property_id: string
          p_reason: string
          p_resubmission_of_request_id: string
          p_source_reference: string
        }
        Returns: Json
      }
      submit_public_interest_request_limited: {
        Args: {
          p_company_name: string
          p_full_name: string
          p_message: string
          p_portfolio_size: string
          p_request_type: string
          p_subject_digest: string
          p_work_email: string
        }
        Returns: string
      }
      transfer_owner_balance_component: {
        Args: {
          p_amount: number
          p_component: Database["public"]["Enums"]["owner_balance_component"]
          p_currency: Database["public"]["Enums"]["currency_code"]
          p_effective_date: string
          p_evidence_reference: string
          p_evidence_sha256: string
          p_from_owner_person_id: string
          p_idempotency_key: string
          p_organization_id: string
          p_property_id: string
          p_reason: string
          p_to_owner_person_id: string
        }
        Returns: Json
      }
      transition_lease_lifecycle: {
        Args: {
          p_effective_date: string
          p_expected_occupancy_id: string
          p_expected_status: string
          p_idempotency_key: string
          p_lease_id: string
          p_organization_id: string
          p_reason: string
          p_scheduled_move_out_date: string
          p_transition: string
        }
        Returns: Json
      }
      update_document: {
        Args: {
          p_category: string
          p_document_id: string
          p_lease_id?: string
          p_organization_id: string
          p_property_id: string
          p_task_id?: string
          p_unit_id?: string
        }
        Returns: string
      }
      update_finance_account: {
        Args: {
          p_account_id: string
          p_account_number: string
          p_description: string
          p_display_name: string
          p_organization_id: string
          p_parent_account_id: string
          p_property_id: string
          p_use_for_lease_charges: boolean
          p_use_for_lease_credits: boolean
          p_use_for_lease_deposits: boolean
        }
        Returns: string
      }
      update_finance_category: {
        Args: {
          p_category_id: string
          p_display_label: string
          p_organization_id: string
          p_reporting_group: string
        }
        Returns: string
      }
      update_financial_reconciliation_source_label: {
        Args: {
          p_display_name: string
          p_masked_reference?: string
          p_organization_id: string
          p_source_id: string
        }
        Returns: string
      }
      update_lease_deposit_requirement: {
        Args: {
          p_amount: number
          p_expected_amount: number
          p_expected_deposit_id?: string
          p_idempotency_key: string
          p_lease_id: string
          p_organization_id: string
          p_reason: string
        }
        Returns: string
      }
      update_lease_with_authoritative_term: {
        Args: {
          p_deposit_amount: number
          p_deposit_currency: Database["public"]["Enums"]["currency_code"]
          p_idempotency_key: string
          p_lease_end_date: string
          p_lease_id: string
          p_lease_start_date: string
          p_lease_status: string
          p_organization_id: string
          p_payment_frequency: string
          p_primary_tenant_person_id: string
          p_property_id: string
          p_rent_amount: number
          p_rent_currency: Database["public"]["Enums"]["currency_code"]
          p_rent_due_day: number
          p_term_status: string
          p_unit_id: string
        }
        Returns: string
      }
      update_lease_with_billing_rules: {
        Args: {
          p_billing_rule: Json
          p_deposit_amount: number
          p_deposit_currency: Database["public"]["Enums"]["currency_code"]
          p_idempotency_key: string
          p_lease_end_date: string
          p_lease_id: string
          p_lease_start_date: string
          p_lease_status: string
          p_organization_id: string
          p_payment_frequency: string
          p_primary_tenant_person_id: string
          p_property_id: string
          p_rent_amount: number
          p_rent_currency: Database["public"]["Enums"]["currency_code"]
          p_rent_due_day: number
          p_term_status: string
          p_unit_id: string
        }
        Returns: Json
      }
      update_maintenance_task: {
        Args: {
          p_actual_cost_amount: number
          p_actual_cost_currency: Database["public"]["Enums"]["currency_code"]
          p_assignee_person_id?: string
          p_branch_id?: string
          p_category: string
          p_checklist: Json
          p_cost_estimate_amount: number
          p_cost_estimate_currency: Database["public"]["Enums"]["currency_code"]
          p_description: string
          p_due_date: string
          p_due_time: string
          p_organization_id: string
          p_priority: string
          p_property_id: string
          p_recurrence_frequency: string
          p_reminder_date: string
          p_reminder_time: string
          p_status: string
          p_task_id: string
          p_title: string
          p_unit_id: string
          p_vendor_person_id: string
        }
        Returns: string
      }
      update_organization_appearance: {
        Args: {
          p_accent_preset: string
          p_accent_seed: string
          p_organization_id: string
          p_theme_mode: string
        }
        Returns: string
      }
      update_organization_branch: {
        Args: {
          p_address: string
          p_branch_id: string
          p_code: string
          p_name: string
          p_organization_id: string
        }
        Returns: string
      }
      update_organization_identity: {
        Args: { p_name: string; p_organization_id: string }
        Returns: string
      }
      update_organization_logo: {
        Args: { p_logo_storage_path: string; p_organization_id: string }
        Returns: string
      }
      update_organization_member_access:
        | {
            Args: {
              p_branch_id: string
              p_member_id: string
              p_organization_id: string
              p_person_id: string
              p_role: string
            }
            Returns: string
          }
        | {
            Args: {
              p_branch_id: string
              p_custom_role_id: string
              p_member_id: string
              p_organization_id: string
              p_person_id: string
              p_role_kind: string
            }
            Returns: string
          }
      update_organization_team: {
        Args: {
          p_branch_id: string
          p_manager_person_id: string
          p_name: string
          p_organization_id: string
          p_team_id: string
        }
        Returns: string
      }
      update_person:
        | {
            Args: {
              p_display_name: string
              p_legal_name: string
              p_notes: string
              p_organization_id: string
              p_party_type: string
              p_person_id: string
              p_primary_email: string
              p_primary_phone: string
              p_roles: string[]
              p_tax_identifier: string
            }
            Returns: string
          }
        | {
            Args: {
              p_display_name: string
              p_legal_name: string
              p_notes: string
              p_organization_id: string
              p_party_type: string
              p_passport_expiry_date: string
              p_passport_number: string
              p_person_id: string
              p_primary_email: string
              p_primary_phone: string
              p_roles: string[]
              p_tax_identifier: string
              p_visa_expiry_date: string
            }
            Returns: string
          }
      update_petty_cash_entry: {
        Args: {
          p_amount: number
          p_category: string
          p_clear_date: string
          p_company_loss_amount?: number
          p_counterparty_person_id?: string
          p_description: string
          p_economic_scope?: string
          p_entry_id: string
          p_entry_kind: string
          p_invoice_date: string
          p_organization_id: string
          p_owner_bill_status?: string
          p_owner_reimbursable_amount?: number
          p_owner_reimbursed_amount?: number
          p_property_id: string
          p_receipt_reference?: string
          p_remark?: string
          p_status: string
          p_supplier: string
          p_unit_id: string
        }
        Returns: Json
      }
      update_property: {
        Args: {
          p_acquisition_date: string
          p_address: string
          p_code: string
          p_name: string
          p_notes: string
          p_organization_id: string
          p_owner: string
          p_owner_ownership_percent: number
          p_owner_person_id: string
          p_owner_started_on: string
          p_property_id: string
          p_property_type: string
          p_status: string
        }
        Returns: string
      }
      update_property_details: {
        Args: {
          p_acquisition_date: string
          p_address: string
          p_code: string
          p_name: string
          p_notes: string
          p_organization_id: string
          p_owner: string
          p_owner_ownership_percent: number
          p_owner_person_id: string
          p_owner_started_on: string
          p_property_id: string
          p_property_type: string
          p_registered_date: string
          p_status: string
        }
        Returns: string
      }
      update_property_details_checked: {
        Args: {
          p_acquisition_date: string
          p_address: string
          p_code: string
          p_expected_version: string
          p_name: string
          p_notes: string
          p_organization_id: string
          p_owner: string
          p_owner_ownership_percent: number
          p_owner_person_id: string
          p_owner_started_on: string
          p_property_id: string
          p_property_type: string
          p_registered_date: string
          p_status: string
        }
        Returns: Json
      }
      update_rent_policy_draft: {
        Args: {
          p_concessions_support_state: string
          p_due_day_source: string
          p_lease_end_proration_rule: string
          p_lease_start_proration_rule: string
          p_mid_period_rent_change_rule: string
          p_notice_period_charging_rule: string
          p_organization_id: string
          p_policy_default_due_day: number
          p_policy_id: string
          p_rent_calculation_timezone: string
          p_rent_free_support_state: string
          p_short_month_due_day_rule: string
          p_supported_frequencies: string[]
          p_waivers_support_state: string
        }
        Returns: string
      }
      update_timeline_event: {
        Args: {
          p_cost_amount: number
          p_cost_currency: Database["public"]["Enums"]["currency_code"]
          p_description: string
          p_event_date: string
          p_event_id: string
          p_event_type: Database["public"]["Enums"]["timeline_event_type"]
          p_organization_id: string
          p_property_id: string
          p_title: string
          p_unit_id: string
        }
        Returns: string
      }
      update_unit:
        | {
            Args: {
              p_bathroom_count: number
              p_bedroom_count: number
              p_floor: string
              p_organization_id: string
              p_property_id: string
              p_size_sqm: number
              p_status: string
              p_unit_id: string
              p_unit_number: string
            }
            Returns: string
          }
        | {
            Args: {
              p_floor: string
              p_organization_id: string
              p_property_id: string
              p_size_sqm: number
              p_status: string
              p_unit_id: string
              p_unit_number: string
            }
            Returns: string
          }
      verify_privileged_email_step_up: {
        Args: {
          p_challenge_id: string
          p_code_digest: string
          p_email_digest: string
          p_organization_id: string
          p_session_id: string
          p_user_id: string
        }
        Returns: boolean
      }
      void_owner_contribution: {
        Args: {
          p_cash_event_id: string
          p_idempotency_key: string
          p_organization_id: string
          p_reason: string
        }
        Returns: Json
      }
      void_petty_cash_entry: {
        Args: {
          p_entry_id: string
          p_organization_id: string
          p_reason: string
        }
        Returns: string
      }
      void_tenant_invoice_checked: {
        Args: {
          p_expected_issue_date: string
          p_expected_lines: Json
          p_idempotency_key: string
          p_invoice_id: string
          p_organization_id: string
          p_reason: string
        }
        Returns: Json
      }
    }
    Enums: {
      currency_code: "USD"
      organization_permission_key:
        | "properties.view"
        | "properties.write"
        | "properties.archive"
        | "people.view"
        | "people.write"
        | "people.archive"
        | "leases.view"
        | "leases.prepare"
        | "leases.activate"
        | "leases.change_terms"
        | "leases.close"
        | "leases.archive"
        | "finance.view"
        | "finance.record_payments"
        | "finance.submit_expenses"
        | "finance.approve_expenses"
        | "finance.correct_records"
        | "finance.close_periods"
        | "finance.publish"
        | "maintenance.view"
        | "maintenance.create_assign"
        | "maintenance.complete"
        | "maintenance.review"
        | "finance.post_expenses"
        | "finance.correct_expenses"
      owner_balance_component:
        | "ips_held_owner_cash"
        | "owner_due_to_ips"
        | "ips_due_to_owner"
        | "security_deposit_custody"
      timeline_event_type:
        | "Lease Started"
        | "Lease Ended"
        | "Tenant Move In"
        | "Tenant Move Out"
        | "Rent Increase"
        | "Maintenance"
        | "Repair"
        | "Renovation"
        | "Inspection"
        | "Document Added"
        | "General Note"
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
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
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      currency_code: ["USD"],
      organization_permission_key: [
        "properties.view",
        "properties.write",
        "properties.archive",
        "people.view",
        "people.write",
        "people.archive",
        "leases.view",
        "leases.prepare",
        "leases.activate",
        "leases.change_terms",
        "leases.close",
        "leases.archive",
        "finance.view",
        "finance.record_payments",
        "finance.submit_expenses",
        "finance.approve_expenses",
        "finance.correct_records",
        "finance.close_periods",
        "finance.publish",
        "maintenance.view",
        "maintenance.create_assign",
        "maintenance.complete",
        "maintenance.review",
        "finance.post_expenses",
        "finance.correct_expenses",
      ],
      owner_balance_component: [
        "ips_held_owner_cash",
        "owner_due_to_ips",
        "ips_due_to_owner",
        "security_deposit_custody",
      ],
      timeline_event_type: [
        "Lease Started",
        "Lease Ended",
        "Tenant Move In",
        "Tenant Move Out",
        "Rent Increase",
        "Maintenance",
        "Repair",
        "Renovation",
        "Inspection",
        "Document Added",
        "General Note",
      ],
    },
  },
} as const
