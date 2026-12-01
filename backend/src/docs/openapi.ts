import type { OpenAPIV3 } from "openapi-types";

// Source contract. docs:export regenerates the distributable JSON.
export const openapi: OpenAPIV3.Document = {
  "openapi": "3.0.3",
  "info": {
    "title": "LeadGPT Outreach API",
    "version": "1.1.0",
    "description": "## Complete lifecycle\n1. Fresh setup only: run npm run setup:registration locally. Check registration availability, then Register with the private setup token and your chosen credentials. Existing operators skip registration and use their saved login.\n2. Execute Login, then Me. The same-origin browser manages the HttpOnly leadgpt_session cookie. Do not paste JWTs or cookies into Authorize.\n3. List mailboxes. If needed, execute Connect with {}, then open its authorizationUrl in this same browser for real Nylas consent. Copy a connected mailbox.id afterward.\n4. Create a 2-5 step draft; copy campaign.id and current revision. Import at least five controlled addresses; replace every sample address. Preview the saved steps.\n5. Read Sending config. dry_run is the safe example. For LIVE, configure the current HTTPS webhook and live worker, deliberately select the LIVE activation example and monitor the report.\n6. Reply from a recipient inbox. Read Inbox, Prospects and Dashboard to verify classification, Replied and cancelled future jobs. Stop as needed and Logout.\n\n### Runtime notes\n- CSV is a JSON string, not multipart. Headers: firstName,lastName,email,company,title. example.com addresses are intentionally rejected: replace with your controlled addresses.\n- Only the worker sends: start npm run worker. It applies eligibility checks, backoff and the sender quota.\n- Mode, sender and sequence are fixed after activation. A worker flag change does not convert a dry-run campaign.\n- Guided walkthrough: /api/docs/workflow. Download the contract: /api/openapi.json.\n- Docs default off in production. To enable deliberately, also set API_ORIGIN to the actual HTTPS API origin.\n- Normal errors are {\"error\":\"message\"}; health has its documented unavailable shape.\n- No credentials or private recipient data are embedded here. Provider callbacks require their actual session/state/signature context.\n"
  },
  "servers": [
    {
      "url": "/",
      "description": "This API origin; recommended for browser-managed cookie testing."
    }
  ],
  "tags": [
    {
      "name": "00 System",
      "description": "API readiness and a private authentication diagnostic."
    },
    {
      "name": "01 First operator",
      "description": "Fresh database-mode registration only. Existing configured operators skip this and use Login."
    },
    {
      "name": "02 Session",
      "description": "Execute Login in this browser; the browser manages the HttpOnly cookie. No bearer token copy step."
    },
    {
      "name": "03 Mailboxes and OAuth",
      "description": "Open returned authorizationUrl in the same browser for actual OAuth, then copy a connected mailbox.id."
    },
    {
      "name": "04 Campaign drafts",
      "description": "Create, read and edit unactivated drafts; use IDs and latest revisions from real responses."
    },
    {
      "name": "05 Prospects and preview",
      "description": "Import at least five addresses you control, inspect each row result, then preview saved steps."
    },
    {
      "name": "06 Sending and worker",
      "description": "Read capability, activate deliberately and inspect jobs. LIVE sends real mail; dry run simulates."
    },
    {
      "name": "07 Replies and review",
      "description": "Inspect matched replies and enrichment issues. Every matched reply stops its recipient."
    },
    {
      "name": "08 Dashboard",
      "description": "Real activity counts plus distinct simulation/unknown counters."
    },
    {
      "name": "09 Provider webhooks",
      "description": "Actual Nylas handshake and signed intake; separate authentication from browser API sessions."
    }
  ],
  "security": [
    {
      "OperatorSession": []
    }
  ],
  "paths": {
    "/api/health": {
      "get": {
        "tags": [
          "00 System"
        ],
        "operationId": "getHealth",
        "summary": "Check API and MongoDB",
        "description": "Public readiness check. Does not verify Nylas or the tunnel.",
        "responses": {
          "200": {
            "description": "Successful operation.",
            "content": {
              "application/json": {
                "schema": {
                  "type": "object",
                  "properties": {
                    "status": {
                      "type": "string",
                      "enum": [
                        "ok"
                      ]
                    },
                    "database": {
                      "type": "string",
                      "enum": [
                        "connected"
                      ]
                    }
                  },
                  "required": [
                    "status",
                    "database"
                  ]
                }
              }
            }
          },
          "503": {
            "description": "MongoDB ping failed.",
            "content": {
              "application/json": {
                "schema": {
                  "type": "object",
                  "properties": {
                    "status": {
                      "type": "string",
                      "enum": [
                        "error"
                      ]
                    },
                    "database": {
                      "type": "string",
                      "enum": [
                        "unavailable"
                      ]
                    }
                  },
                  "required": [
                    "status",
                    "database"
                  ]
                }
              }
            }
          }
        },
        "security": []
      }
    },
    "/api/auth/registration": {
      "get": {
        "tags": [
          "01 First operator"
        ],
        "operationId": "getRegistrationStatus",
        "summary": "Check registration availability",
        "description": "Start here. Existing environment-based installations already have an operator; use Login. A fresh AUTH_MODE=database setup can register its first operator after local setup:registration.",
        "responses": {
          "200": {
            "description": "Successful operation.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/RegistrationStatus"
                }
              }
            }
          },
          "500": {
            "description": "Unexpected server error.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": []
      }
    },
    "/api/auth/register": {
      "post": {
        "tags": [
          "01 First operator"
        ],
        "operationId": "registerOperator",
        "summary": "Register the first operator",
        "description": "Fresh setup only. Run npm run setup:registration locally and enter its private setup token. Stores exactly one bcrypt-hashed Mongo operator; a singleton ID prevents concurrent registration duplicates. Execute Login afterward. Existing configured operators return 409. This is not multi-user registration.",
        "responses": {
          "201": {
            "description": "Successful operation.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/OperatorResponse"
                }
              }
            }
          },
          "400": {
            "description": "Invalid input, ID, CSV, template or payload.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "Untrusted browser Origin or invalid setup token.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "409": {
            "description": "State or revision conflict.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "Too many attempts. Retry after the rate-limit window.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "Unexpected server error.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "Service or required configuration unavailable.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "OperatorSetupToken": []
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/RegisterInput"
              }
            }
          }
        }
      }
    },
    "/api/auth/login": {
      "post": {
        "tags": [
          "02 Session"
        ],
        "operationId": "loginOperator",
        "summary": "Log in and set the session cookie",
        "description": "Use your current saved credentials or the credentials just registered. Execute in this same-origin Swagger UI: the browser stores HttpOnly leadgpt_session and sends it on subsequent requests. Do not paste JWTs/cookies into Authorize.",
        "responses": {
          "200": {
            "description": "Successful operation.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/OperatorResponse"
                }
              }
            },
            "headers": {
              "Set-Cookie": {
                "description": "HttpOnly leadgpt_session; SameSite=Lax; Path=/; one-hour expiry; Secure on production HTTPS. Browser-managed, not returned as JSON.",
                "schema": {
                  "type": "string"
                }
              }
            }
          },
          "400": {
            "description": "Invalid input, ID, CSV, template or payload.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "Session absent/expired/revoked or webhook signature invalid.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "Untrusted browser Origin or invalid setup token.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "Too many attempts. Retry after the rate-limit window.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "Unexpected server error.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "Service or required configuration unavailable.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/LoginInput"
              }
            }
          }
        }
      }
    },
    "/api/auth/me": {
      "get": {
        "tags": [
          "02 Session"
        ],
        "operationId": "getCurrentOperator",
        "summary": "Read the signed-in operator",
        "description": "Verifies the JWT and active Mongo session. Execute after Login to check browser cookie authentication.",
        "responses": {
          "200": {
            "description": "Successful operation.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/OperatorResponse"
                }
              }
            }
          },
          "401": {
            "description": "Session absent/expired/revoked or webhook signature invalid.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "Unexpected server error.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        }
      }
    },
    "/api/auth/logout": {
      "post": {
        "tags": [
          "02 Session"
        ],
        "operationId": "logoutOperator",
        "summary": "Log out and revoke this session",
        "description": "Deletes the active server session and clears the cookie. Me then returns 401.",
        "responses": {
          "204": {
            "description": "Success; no response body."
          },
          "401": {
            "description": "Session absent/expired/revoked or webhook signature invalid.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "Untrusted browser Origin or invalid setup token.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "Unexpected server error.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        }
      }
    },
    "/api/protected": {
      "get": {
        "tags": [
          "00 System"
        ],
        "operationId": "getProtectedStatus",
        "summary": "Check an authenticated request",
        "description": "Small private diagnostic endpoint.",
        "responses": {
          "200": {
            "description": "Successful operation.",
            "content": {
              "application/json": {
                "schema": {
                  "type": "object",
                  "properties": {
                    "message": {
                      "type": "string"
                    },
                    "user": {
                      "$ref": "#/components/schemas/Operator"
                    }
                  },
                  "required": [
                    "message",
                    "user"
                  ]
                }
              }
            }
          },
          "401": {
            "description": "Session absent/expired/revoked or webhook signature invalid.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "Unexpected server error.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        }
      }
    },
    "/api/mailboxes": {
      "get": {
        "tags": [
          "03 Mailboxes and OAuth"
        ],
        "operationId": "listMailboxes",
        "summary": "List mailbox connections",
        "description": "Connect at least one account. Provider grant IDs/tokens remain server-side. Copy a connected mailbox.id.",
        "responses": {
          "200": {
            "description": "Successful operation.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/MailboxList"
                }
              }
            }
          },
          "401": {
            "description": "Session absent/expired/revoked or webhook signature invalid.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "Unexpected server error.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        }
      }
    },
    "/api/mailboxes/nylas/connect": {
      "post": {
        "tags": [
          "03 Mailboxes and OAuth"
        ],
        "operationId": "connectMailbox",
        "summary": "Start Nylas mailbox OAuth",
        "description": "Execute with {}. Open the returned authorizationUrl in this SAME browser to complete real provider consent. The provider redirects to the callback with code/state. Do not fetch it as JSON or invent the callback parameters.",
        "responses": {
          "200": {
            "description": "Successful operation.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/ConnectResponse"
                }
              }
            }
          },
          "400": {
            "description": "Invalid input, ID, CSV, template or payload.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "Session absent/expired/revoked or webhook signature invalid.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "Untrusted browser Origin or invalid setup token.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "Resource not found.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "409": {
            "description": "State or revision conflict.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "Unexpected server error.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "Service or required configuration unavailable.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/ConnectInput"
              },
              "examples": {
                "newConnection": {
                  "summary": "Connect a new account",
                  "value": {}
                },
                "reconnect": {
                  "summary": "Reconnect an existing account",
                  "value": {
                    "mailboxId": "507f1f77bcf86cd799439011"
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/mailboxes/nylas/callback": {
      "get": {
        "tags": [
          "03 Mailboxes and OAuth"
        ],
        "operationId": "completeMailboxOAuth",
        "summary": "Nylas browser callback",
        "description": "Provider callback, not a manual user step. Requires active session, matching OAuth cookie and single-use state. Redirects to the configured frontend.",
        "responses": {
          "303": {
            "description": "Frontend redirect with mailbox=connected, invalid_state, cancelled or failed.",
            "headers": {
              "Location": {
                "schema": {
                  "type": "string",
                  "format": "uri"
                }
              }
            }
          },
          "401": {
            "description": "Session absent/expired/revoked or webhook signature invalid.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "Unexpected server error.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "parameters": [
          {
            "name": "code",
            "in": "query",
            "schema": {
              "type": "string",
              "maxLength": 4096
            },
            "description": "Provider code.",
            "required": false
          },
          {
            "name": "state",
            "in": "query",
            "schema": {
              "type": "string"
            },
            "description": "Provider state.",
            "required": false
          },
          {
            "name": "error",
            "in": "query",
            "schema": {
              "type": "string"
            },
            "description": "Provider cancellation/error.",
            "required": false
          }
        ]
      }
    },
    "/api/mailboxes/{id}/refresh": {
      "post": {
        "tags": [
          "03 Mailboxes and OAuth"
        ],
        "operationId": "refreshMailbox",
        "summary": "Check mailbox connection",
        "description": "Checks the provider grant, then uses revision protection to set connected or needs_reauth.",
        "responses": {
          "200": {
            "description": "Successful operation.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/MailboxResponse"
                }
              }
            }
          },
          "400": {
            "description": "Invalid input, ID, CSV, template or payload.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "Session absent/expired/revoked or webhook signature invalid.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "Untrusted browser Origin or invalid setup token.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "Resource not found.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "409": {
            "description": "State or revision conflict.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "Unexpected server error.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "502": {
            "description": "Provider operation failed or remains pending.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "Service or required configuration unavailable.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "schema": {
              "$ref": "#/components/schemas/ObjectId"
            },
            "description": "Actual resource ID returned by the API.",
            "required": true
          }
        ]
      }
    },
    "/api/mailboxes/{id}/disconnect": {
      "post": {
        "tags": [
          "03 Mailboxes and OAuth"
        ],
        "operationId": "disconnectMailbox",
        "summary": "Disconnect the sending mailbox",
        "description": "Blocks before revocation. If pending, retry to finish disconnecting. No new sends use a disconnecting/disconnected account.",
        "responses": {
          "200": {
            "description": "Successful operation.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/MailboxResponse"
                }
              }
            }
          },
          "400": {
            "description": "Invalid input, ID, CSV, template or payload.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "Session absent/expired/revoked or webhook signature invalid.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "Untrusted browser Origin or invalid setup token.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "Resource not found.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "409": {
            "description": "State or revision conflict.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "Unexpected server error.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "502": {
            "description": "Provider operation failed or remains pending.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "Service or required configuration unavailable.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "schema": {
              "$ref": "#/components/schemas/ObjectId"
            },
            "description": "Actual resource ID returned by the API.",
            "required": true
          }
        ]
      }
    },
    "/api/campaigns/templates": {
      "get": {
        "tags": [
          "04 Campaign drafts"
        ],
        "operationId": "getCampaignTemplates",
        "summary": "Read default steps and variables",
        "description": "Variables: {{firstName}}, {{lastName}}, {{email}}, {{company}}, {{title}}. Replace [Your Name] before activation.",
        "responses": {
          "200": {
            "description": "Successful operation.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Templates"
                }
              }
            }
          },
          "401": {
            "description": "Session absent/expired/revoked or webhook signature invalid.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "Unexpected server error.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        }
      }
    },
    "/api/campaigns": {
      "get": {
        "tags": [
          "04 Campaign drafts"
        ],
        "operationId": "listCampaigns",
        "summary": "List campaign summaries",
        "description": "Read a selected draft to get its latest revision before writing.",
        "responses": {
          "200": {
            "description": "Successful operation.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/CampaignList"
                }
              }
            }
          },
          "401": {
            "description": "Session absent/expired/revoked or webhook signature invalid.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "Unexpected server error.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        }
      },
      "post": {
        "tags": [
          "04 Campaign drafts"
        ],
        "operationId": "createCampaign",
        "summary": "Create a campaign draft",
        "description": "Requires connected mailbox and 2-5 ordered valid steps, first delay 0. Copy campaign.id and revision from the response. No email is sent until later activation/worker processing.",
        "responses": {
          "201": {
            "description": "Successful operation.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/CampaignResponse"
                }
              }
            },
            "links": {
              "ReadCreatedCampaign": {
                "operationId": "getCampaign",
                "parameters": {
                  "id": "$response.body#/campaign/id"
                }
              }
            }
          },
          "400": {
            "description": "Invalid input, ID, CSV, template or payload.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "Session absent/expired/revoked or webhook signature invalid.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "Untrusted browser Origin or invalid setup token.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "409": {
            "description": "State or revision conflict.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "Unexpected server error.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/CampaignInput"
              }
            }
          }
        }
      }
    },
    "/api/campaigns/{id}": {
      "get": {
        "tags": [
          "04 Campaign drafts"
        ],
        "operationId": "getCampaign",
        "summary": "Read a saved campaign",
        "description": "Returns steps and the current revision. Use that revision in updates/activation.",
        "responses": {
          "200": {
            "description": "Successful operation.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/CampaignResponse"
                }
              }
            }
          },
          "400": {
            "description": "Invalid input, ID, CSV, template or payload.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "Session absent/expired/revoked or webhook signature invalid.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "Resource not found.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "Unexpected server error.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "schema": {
              "$ref": "#/components/schemas/ObjectId"
            },
            "description": "Actual resource ID returned by the API.",
            "required": true
          }
        ]
      },
      "patch": {
        "tags": [
          "04 Campaign drafts"
        ],
        "operationId": "updateCampaign",
        "summary": "Update an editable draft",
        "description": "Send the full draft plus current revision. Only status=draft may be changed. Successful edits replace the revision; stale/non-draft requests conflict.",
        "responses": {
          "200": {
            "description": "Successful operation.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/CampaignResponse"
                }
              }
            }
          },
          "400": {
            "description": "Invalid input, ID, CSV, template or payload.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "Session absent/expired/revoked or webhook signature invalid.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "Untrusted browser Origin or invalid setup token.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "409": {
            "description": "State or revision conflict.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "Unexpected server error.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "schema": {
              "$ref": "#/components/schemas/ObjectId"
            },
            "description": "Actual resource ID returned by the API.",
            "required": true
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/CampaignUpdate"
              }
            }
          }
        }
      }
    },
    "/api/campaigns/{id}/mailbox": {
      "post": {
        "tags": [
          "04 Campaign drafts"
        ],
        "operationId": "selectCampaignMailbox",
        "summary": "Repair a draft mailbox selection",
        "description": "Choose a connected mailbox and current revision. Preserves existing steps and imported recipients. Draft only.",
        "responses": {
          "200": {
            "description": "Successful operation.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/SelectMailboxResponse"
                }
              }
            }
          },
          "400": {
            "description": "Invalid input, ID, CSV, template or payload.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "Session absent/expired/revoked or webhook signature invalid.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "Untrusted browser Origin or invalid setup token.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "Resource not found.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "409": {
            "description": "State or revision conflict.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "Unexpected server error.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "schema": {
              "$ref": "#/components/schemas/ObjectId"
            },
            "description": "Actual resource ID returned by the API.",
            "required": true
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/SelectMailboxInput"
              }
            }
          }
        }
      }
    },
    "/api/campaigns/{id}/prospects/import": {
      "post": {
        "tags": [
          "05 Prospects and preview"
        ],
        "operationId": "importProspects",
        "summary": "Import controlled recipients from CSV",
        "description": "JSON with csv string and controlledAddressesConfirmed=true. Not multipart. Replace all example.com/sample addresses; 500 rows/256 KB max. firstName/email required. Reimport skips duplicates per campaign and preserves contact progress. HTTP 200 may contain invalid rows: inspect report.",
        "responses": {
          "200": {
            "description": "Successful operation.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/ImportResponse"
                }
              }
            }
          },
          "400": {
            "description": "Invalid input, ID, CSV, template or payload.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "Session absent/expired/revoked or webhook signature invalid.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "Untrusted browser Origin or invalid setup token.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "Resource not found.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "409": {
            "description": "State or revision conflict.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "413": {
            "description": "Byte limit exceeded.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "Unexpected server error.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "schema": {
              "$ref": "#/components/schemas/ObjectId"
            },
            "description": "Actual resource ID returned by the API.",
            "required": true
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/CsvImportInput"
              }
            }
          }
        }
      }
    },
    "/api/campaigns/{id}/prospects": {
      "get": {
        "tags": [
          "05 Prospects and preview"
        ],
        "operationId": "listProspects",
        "summary": "List imported prospects",
        "description": "Copy prospect.id for preview. API pending means Not Started in the UI. currentStep is real; simulatedStep is separate.",
        "responses": {
          "200": {
            "description": "Successful operation.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/ProspectPage"
                }
              }
            }
          },
          "400": {
            "description": "Invalid input, ID, CSV, template or payload.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "Session absent/expired/revoked or webhook signature invalid.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "Resource not found.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "Unexpected server error.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "schema": {
              "$ref": "#/components/schemas/ObjectId"
            },
            "description": "Actual resource ID returned by the API.",
            "required": true
          },
          {
            "name": "page",
            "in": "query",
            "schema": {
              "type": "integer",
              "minimum": 1,
              "maximum": 10000,
              "default": 1
            },
            "description": "",
            "required": false
          },
          {
            "name": "limit",
            "in": "query",
            "schema": {
              "type": "integer",
              "minimum": 1,
              "maximum": 100,
              "default": 50
            },
            "description": "",
            "required": false
          }
        ]
      }
    },
    "/api/campaigns/{id}/preview": {
      "get": {
        "tags": [
          "05 Prospects and preview"
        ],
        "operationId": "previewEmail",
        "summary": "Preview a personalized email",
        "description": "Renders saved step/recipient data without sending. Review every step.",
        "responses": {
          "200": {
            "description": "Successful operation.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/PreviewResponse"
                }
              }
            }
          },
          "400": {
            "description": "Invalid input, ID, CSV, template or payload.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "Session absent/expired/revoked or webhook signature invalid.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "Resource not found.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "Unexpected server error.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "schema": {
              "$ref": "#/components/schemas/ObjectId"
            },
            "description": "Actual resource ID returned by the API.",
            "required": true
          },
          {
            "name": "prospectId",
            "in": "query",
            "schema": {
              "$ref": "#/components/schemas/ObjectId"
            },
            "description": "Recipient in this campaign.",
            "required": true
          },
          {
            "name": "stepNumber",
            "in": "query",
            "schema": {
              "type": "integer",
              "minimum": 1,
              "maximum": 5,
              "default": 1
            },
            "description": "Saved step.",
            "required": true
          }
        ]
      }
    },
    "/api/sending/config": {
      "get": {
        "tags": [
          "06 Sending and worker"
        ],
        "operationId": "getSendingConfig",
        "summary": "Check live permission and worker",
        "description": "liveEnabled needs API DRY_RUN=false, Nylas configuration and signed webhook secret. liveOnline also needs a live worker. Configure setup:webhooks and setup:worker -- --live, then restart API/worker. Installed secret alone does not prove public delivery.",
        "responses": {
          "200": {
            "description": "Successful operation.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/SendingConfig"
                }
              }
            }
          },
          "401": {
            "description": "Session absent/expired/revoked or webhook signature invalid.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "Unexpected server error.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        }
      }
    },
    "/api/campaigns/{id}/activate": {
      "post": {
        "tags": [
          "06 Sending and worker"
        ],
        "operationId": "activateCampaign",
        "summary": "Activate dry run or LIVE sending",
        "description": "Needs at least five unique controlled recipients, valid rendered steps and connected mailbox. Queues first jobs; only the separate worker dispatches. dry_run simulates; live sends REAL email. Mode/steps/sender are fixed after activation. Next delay starts after previous success. Create a new draft to switch from an activated dry run. Live quota is separate.",
        "responses": {
          "200": {
            "description": "Successful operation.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/CampaignResponse"
                }
              }
            }
          },
          "400": {
            "description": "Invalid input, ID, CSV, template or payload.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "Session absent/expired/revoked or webhook signature invalid.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "Untrusted browser Origin or invalid setup token.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "Resource not found.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "409": {
            "description": "State or revision conflict.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "Unexpected server error.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "schema": {
              "$ref": "#/components/schemas/ObjectId"
            },
            "description": "Actual resource ID returned by the API.",
            "required": true
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/ActivateInput"
              },
              "examples": {
                "dryRun": {
                  "summary": "Simulate without email",
                  "value": {
                    "revision": "7f443814-f0b2-490c-8b63-4d4c1db00210",
                    "mode": "dry_run",
                    "controlledAddressesConfirmed": true
                  }
                },
                "liveSending": {
                  "summary": "LIVE - actual outbound email",
                  "value": {
                    "revision": "7f443814-f0b2-490c-8b63-4d4c1db00210",
                    "mode": "live",
                    "controlledAddressesConfirmed": true
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/campaigns/{id}/sending": {
      "get": {
        "tags": [
          "06 Sending and worker"
        ],
        "operationId": "getSendingReport",
        "summary": "Monitor jobs, quota and errors",
        "description": "Up to 50 recent jobs. sent means confirmed provider response, not independent inbox delivery. unknown is Needs review: inspect Sent Items before considering retry. Default allowance is 20 per sender/mode/UTC day. A reply cancels future work but cannot retract an in-flight provider call.",
        "responses": {
          "200": {
            "description": "Successful operation.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/SendingResponse"
                }
              }
            }
          },
          "400": {
            "description": "Invalid input, ID, CSV, template or payload.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "Session absent/expired/revoked or webhook signature invalid.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "Resource not found.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "Unexpected server error.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "schema": {
              "$ref": "#/components/schemas/ObjectId"
            },
            "description": "Actual resource ID returned by the API.",
            "required": true
          }
        ]
      }
    },
    "/api/campaigns/{id}/stop": {
      "post": {
        "tags": [
          "06 Sending and worker"
        ],
        "operationId": "stopCampaign",
        "summary": "Stop and cancel remaining jobs",
        "description": "Permanent stop, not pause/resume. Cancels queued/claimed work and cannot retract a send already underway.",
        "responses": {
          "200": {
            "description": "Successful operation.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/CampaignResponse"
                }
              }
            }
          },
          "400": {
            "description": "Invalid input, ID, CSV, template or payload.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "Session absent/expired/revoked or webhook signature invalid.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "Untrusted browser Origin or invalid setup token.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "Resource not found.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "409": {
            "description": "State or revision conflict.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "Unexpected server error.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "schema": {
              "$ref": "#/components/schemas/ObjectId"
            },
            "description": "Actual resource ID returned by the API.",
            "required": true
          }
        ]
      }
    },
    "/api/inbox": {
      "get": {
        "tags": [
          "07 Replies and review"
        ],
        "operationId": "listReplies",
        "summary": "Read matched replies",
        "description": "Reply to a delivered campaign email from the controlled recipient account while API/tunnel/worker run. Matching stops the prospect and cancels future jobs before classification. Four labels are required; duplicate deliveries do not create another inbox item.",
        "responses": {
          "200": {
            "description": "Successful operation.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/InboxPage"
                }
              }
            }
          },
          "400": {
            "description": "Invalid input, ID, CSV, template or payload.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "Session absent/expired/revoked or webhook signature invalid.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "Unexpected server error.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "parameters": [
          {
            "name": "page",
            "in": "query",
            "schema": {
              "type": "integer",
              "minimum": 1,
              "maximum": 10000,
              "default": 1
            },
            "description": "",
            "required": false
          },
          {
            "name": "limit",
            "in": "query",
            "schema": {
              "type": "integer",
              "minimum": 1,
              "maximum": 50,
              "default": 20
            },
            "description": "",
            "required": false
          }
        ]
      }
    },
    "/api/inbox/status": {
      "get": {
        "tags": [
          "07 Replies and review"
        ],
        "operationId": "getReplyStatus",
        "summary": "Check webhook and attention events",
        "description": "Installed-secret status, last actual notification, pending work and up to 10 retry/review/failed events. Unresolved incoming messages can pause new live dispatch for their grant.",
        "responses": {
          "200": {
            "description": "Successful operation.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/InboxStatus"
                }
              }
            }
          },
          "401": {
            "description": "Session absent/expired/revoked or webhook signature invalid.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "Unexpected server error.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        }
      }
    },
    "/api/inbox/events/{id}/retry": {
      "post": {
        "tags": [
          "07 Replies and review"
        ],
        "operationId": "retryReplyEvent",
        "summary": "Retry incoming-message processing",
        "description": "Resets retry/review/failed work for the worker. Does not create or resend an email. Matched recipients remain stopped.",
        "responses": {
          "204": {
            "description": "Success; no response body."
          },
          "400": {
            "description": "Invalid input, ID, CSV, template or payload.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "Session absent/expired/revoked or webhook signature invalid.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "Untrusted browser Origin or invalid setup token.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "409": {
            "description": "State or revision conflict.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "Unexpected server error.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "schema": {
              "type": "string",
              "pattern": "^[a-fA-F0-9]{64}$"
            },
            "description": "Attention event ID: 64-character SHA-256 key, not ObjectId.",
            "required": true
          }
        ]
      }
    },
    "/api/inbox/events/{id}/dismiss": {
      "post": {
        "tags": [
          "07 Replies and review"
        ],
        "operationId": "dismissUnrelatedEvent",
        "summary": "Mark an unmatched event unrelated",
        "description": "Requires explicit confirmation. Releases its sending block; a matched reply cannot be dismissed into resuming that recipient.",
        "responses": {
          "204": {
            "description": "Success; no response body."
          },
          "400": {
            "description": "Invalid input, ID, CSV, template or payload.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "Session absent/expired/revoked or webhook signature invalid.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "Untrusted browser Origin or invalid setup token.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "409": {
            "description": "State or revision conflict.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "Unexpected server error.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "schema": {
              "type": "string",
              "pattern": "^[a-fA-F0-9]{64}$"
            },
            "description": "Attention event ID: 64-character SHA-256 key, not ObjectId.",
            "required": true
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/DismissInput"
              }
            }
          }
        }
      }
    },
    "/api/dashboard": {
      "get": {
        "tags": [
          "08 Dashboard"
        ],
        "operationId": "getDashboard",
        "summary": "Read outreach totals",
        "description": "Real sent/failed jobs, distinct matched replies, interested reply messages, prospects and active campaigns. Simulations and unknown outcomes are separate.",
        "responses": {
          "200": {
            "description": "Successful operation.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/DashboardResponse"
                }
              }
            }
          },
          "401": {
            "description": "Session absent/expired/revoked or webhook signature invalid.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "Unexpected server error.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        }
      }
    },
    "/api/webhooks/nylas": {
      "get": {
        "tags": [
          "09 Provider webhooks"
        ],
        "operationId": "verifyWebhookChallenge",
        "summary": "Verify the public HTTPS challenge",
        "description": "Echoes challenge exactly. Available before installing a secret. setup:webhooks probes this endpoint before registration.",
        "responses": {
          "200": {
            "description": "Exact text, no JSON wrapper.",
            "content": {
              "text/plain": {
                "schema": {
                  "type": "string"
                },
                "example": "hello"
              }
            }
          },
          "400": {
            "description": "Invalid input, ID, CSV, template or payload.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [],
        "parameters": [
          {
            "name": "challenge",
            "in": "query",
            "schema": {
              "type": "string",
              "minLength": 1,
              "maxLength": 4096,
              "example": "hello"
            },
            "description": "Exact echo.",
            "required": true
          }
        ]
      },
      "post": {
        "tags": [
          "09 Provider webhooks"
        ],
        "operationId": "receiveNylasWebhook",
        "summary": "Receive a signed Nylas notification",
        "description": "Provider operation. Signature is HMAC-SHA256 over EXACT raw wire bytes. Never enter the webhook secret itself as X-Nylas-Signature. Swagger formatting may differ from separately signed bytes. Prefer a real reply, or correctly signed local fixture. Limit 2 MB; gzip bytes are verified before bounded decompression. Store per grant/message ID; fast matching stops before classification. Persistence failure returns 503 for retry.",
        "responses": {
          "202": {
            "description": "Successful operation.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/WebhookAccepted"
                }
              }
            }
          },
          "400": {
            "description": "Invalid input, ID, CSV, template or payload.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "Session absent/expired/revoked or webhook signature invalid.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "413": {
            "description": "Byte limit exceeded.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "415": {
            "description": "Unsupported webhook encoding.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "Service or required configuration unavailable.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "200": {
            "description": "Valid signed but unsupported event type.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/WebhookIgnored"
                }
              }
            }
          }
        },
        "security": [
          {
            "NylasSignature": []
          }
        ],
        "parameters": [
          {
            "name": "Content-Encoding",
            "in": "header",
            "schema": {
              "type": "string",
              "enum": [
                "identity",
                "gzip"
              ],
              "default": "identity"
            },
            "description": "Provider delivery encoding.",
            "required": false
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/NylasNotification"
              }
            }
          }
        }
      }
    }
  },
  "components": {
    "securitySchemes": {
      "OperatorSession": {
        "type": "apiKey",
        "in": "cookie",
        "name": "leadgpt_session",
        "description": "Browser-managed HttpOnly cookie set by Login. Do not paste a JWT."
      },
      "OperatorSetupToken": {
        "type": "apiKey",
        "in": "header",
        "name": "X-Operator-Setup-Token",
        "description": "Fresh first-operator registration only. Private token from setup:registration; not a Nylas key."
      },
      "NylasSignature": {
        "type": "apiKey",
        "in": "header",
        "name": "X-Nylas-Signature",
        "description": "Per-request HMAC over exact raw bytes; never enter the webhook secret itself."
      }
    },
    "schemas": {
      "Error": {
        "type": "object",
        "properties": {
          "error": {
            "type": "string",
            "example": "A valid email and password are required"
          }
        },
        "required": [
          "error"
        ]
      },
      "ObjectId": {
        "type": "string",
        "pattern": "^[a-fA-F0-9]{24}$",
        "example": "507f1f77bcf86cd799439012",
        "description": "Copy an actual MongoDB resource ID from a response."
      },
      "Revision": {
        "type": "string",
        "minLength": 1,
        "maxLength": 200,
        "example": "7f443814-f0b2-490c-8b63-4d4c1db00210",
        "description": "Copy the latest campaign.revision; updates replace it."
      },
      "Operator": {
        "type": "object",
        "properties": {
          "email": {
            "type": "string",
            "format": "email",
            "example": "operator@example.com"
          }
        },
        "required": [
          "email"
        ]
      },
      "OperatorResponse": {
        "type": "object",
        "properties": {
          "user": {
            "$ref": "#/components/schemas/Operator"
          }
        },
        "required": [
          "user"
        ]
      },
      "RegistrationStatus": {
        "type": "object",
        "properties": {
          "singleOperator": {
            "type": "boolean",
            "enum": [
              true
            ]
          },
          "configured": {
            "type": "boolean"
          },
          "registrationEnabled": {
            "type": "boolean"
          },
          "authMode": {
            "type": "string",
            "enum": [
              "environment",
              "database"
            ]
          }
        },
        "required": [
          "singleOperator",
          "configured",
          "registrationEnabled",
          "authMode"
        ]
      },
      "LoginInput": {
        "type": "object",
        "properties": {
          "email": {
            "type": "string",
            "format": "email",
            "example": "operator@example.com"
          },
          "password": {
            "type": "string",
            "format": "password",
            "minLength": 1,
            "maxLength": 72,
            "writeOnly": true,
            "description": "Your saved password; also limited to 72 UTF-8 bytes."
          }
        },
        "required": [
          "email",
          "password"
        ]
      },
      "RegisterInput": {
        "type": "object",
        "properties": {
          "email": {
            "type": "string",
            "format": "email",
            "example": "operator@example.com"
          },
          "password": {
            "type": "string",
            "format": "password",
            "minLength": 12,
            "maxLength": 72,
            "writeOnly": true,
            "description": "Choose your own password: 12+ characters, at most 72 UTF-8 bytes."
          }
        },
        "required": [
          "email",
          "password"
        ],
        "additionalProperties": false
      },
      "Mailbox": {
        "type": "object",
        "properties": {
          "id": {
            "$ref": "#/components/schemas/ObjectId"
          },
          "email": {
            "type": "string",
            "format": "email"
          },
          "provider": {
            "type": "string",
            "example": "google"
          },
          "status": {
            "type": "string",
            "enum": [
              "connected",
              "needs_reauth",
              "disconnecting",
              "disconnected"
            ]
          },
          "connectedAt": {
            "type": "string",
            "format": "date-time"
          },
          "lastCheckedAt": {
            "type": "string",
            "format": "date-time"
          }
        },
        "required": [
          "id",
          "email",
          "provider",
          "status",
          "connectedAt",
          "lastCheckedAt"
        ]
      },
      "MailboxResponse": {
        "type": "object",
        "properties": {
          "mailbox": {
            "$ref": "#/components/schemas/Mailbox"
          }
        },
        "required": [
          "mailbox"
        ]
      },
      "MailboxList": {
        "type": "object",
        "properties": {
          "configured": {
            "type": "boolean",
            "description": "Server-side Nylas configuration exists."
          },
          "mailboxes": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/Mailbox"
            }
          }
        },
        "required": [
          "configured",
          "mailboxes"
        ]
      },
      "ConnectInput": {
        "type": "object",
        "properties": {
          "mailboxId": {
            "$ref": "#/components/schemas/ObjectId"
          }
        },
        "description": "Use {} for a new connection, or an existing mailbox ID to reconnect."
      },
      "ConnectResponse": {
        "type": "object",
        "properties": {
          "authorizationUrl": {
            "type": "string",
            "format": "uri",
            "description": "Open this exact URL in the same browser used for Login."
          }
        },
        "required": [
          "authorizationUrl"
        ]
      },
      "CampaignStep": {
        "type": "object",
        "properties": {
          "stepNumber": {
            "type": "integer",
            "minimum": 1,
            "maximum": 5
          },
          "delayMinutes": {
            "type": "integer",
            "minimum": 0,
            "maximum": 43200,
            "description": "After preceding successful send; step 1 must be 0."
          },
          "subject": {
            "type": "string",
            "minLength": 1,
            "maxLength": 255,
            "description": "No line breaks; only the five supported template variables."
          },
          "body": {
            "type": "string",
            "minLength": 1,
            "maxLength": 20000,
            "description": "Plain text. Replace [Your Name] before activation. HTML is escaped for sending."
          }
        },
        "required": [
          "stepNumber",
          "delayMinutes",
          "subject",
          "body"
        ]
      },
      "CampaignInput": {
        "type": "object",
        "properties": {
          "name": {
            "type": "string",
            "minLength": 1,
            "maxLength": 120
          },
          "mailboxId": {
            "$ref": "#/components/schemas/ObjectId"
          },
          "steps": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/CampaignStep"
            },
            "minItems": 2,
            "maxItems": 5,
            "description": "Number consecutively from 1, with first delay 0."
          }
        },
        "required": [
          "name",
          "mailboxId",
          "steps"
        ],
        "example": {
          "name": "Controlled interview demo",
          "mailboxId": "507f1f77bcf86cd799439011",
          "steps": [
            {
              "stepNumber": 1,
              "delayMinutes": 0,
              "subject": "{{firstName}}, an idea for {{company}}",
              "body": "Hi {{firstName}},\nWould a short conversation be useful for {{company}}?\nBest,\nSandeep"
            },
            {
              "stepNumber": 2,
              "delayMinutes": 5,
              "subject": "Following up, {{firstName}}",
              "body": "Hi {{firstName}},\nFollowing up on my earlier note.\nBest,\nSandeep"
            }
          ]
        }
      },
      "CampaignUpdate": {
        "type": "object",
        "properties": {
          "name": {
            "type": "string",
            "minLength": 1,
            "maxLength": 120
          },
          "mailboxId": {
            "$ref": "#/components/schemas/ObjectId"
          },
          "steps": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/CampaignStep"
            },
            "minItems": 2,
            "maxItems": 5,
            "description": "Number consecutively from 1, with first delay 0."
          },
          "revision": {
            "$ref": "#/components/schemas/Revision"
          }
        },
        "required": [
          "name",
          "mailboxId",
          "steps",
          "revision"
        ],
        "example": {
          "name": "Controlled interview demo",
          "mailboxId": "507f1f77bcf86cd799439011",
          "steps": [
            {
              "stepNumber": 1,
              "delayMinutes": 0,
              "subject": "{{firstName}}, an idea for {{company}}",
              "body": "Hi {{firstName}},\nWould a short conversation be useful for {{company}}?\nBest,\nSandeep"
            },
            {
              "stepNumber": 2,
              "delayMinutes": 5,
              "subject": "Following up, {{firstName}}",
              "body": "Hi {{firstName}},\nFollowing up on my earlier note.\nBest,\nSandeep"
            }
          ],
          "revision": "7f443814-f0b2-490c-8b63-4d4c1db00210"
        }
      },
      "Campaign": {
        "type": "object",
        "properties": {
          "id": {
            "$ref": "#/components/schemas/ObjectId"
          },
          "name": {
            "type": "string"
          },
          "mailboxId": {
            "$ref": "#/components/schemas/ObjectId"
          },
          "status": {
            "type": "string",
            "enum": [
              "draft",
              "activating",
              "active",
              "completed",
              "cancelled"
            ]
          },
          "revision": {
            "$ref": "#/components/schemas/Revision"
          },
          "createdAt": {
            "type": "string",
            "format": "date-time"
          },
          "updatedAt": {
            "type": "string",
            "format": "date-time"
          },
          "mode": {
            "type": "string",
            "nullable": true,
            "enum": [
              "dry_run",
              "live",
              null
            ]
          },
          "prospectCount": {
            "type": "integer",
            "minimum": 0
          },
          "steps": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/CampaignStep"
            }
          }
        },
        "required": [
          "id",
          "name",
          "mailboxId",
          "status",
          "revision",
          "createdAt",
          "updatedAt",
          "mode",
          "prospectCount",
          "steps"
        ]
      },
      "CampaignResponse": {
        "type": "object",
        "properties": {
          "campaign": {
            "$ref": "#/components/schemas/Campaign"
          }
        },
        "required": [
          "campaign"
        ]
      },
      "CampaignSummary": {
        "type": "object",
        "properties": {
          "id": {
            "$ref": "#/components/schemas/ObjectId"
          },
          "name": {
            "type": "string"
          },
          "mailboxId": {
            "$ref": "#/components/schemas/ObjectId"
          },
          "status": {
            "type": "string",
            "enum": [
              "draft",
              "activating",
              "active",
              "completed",
              "cancelled"
            ]
          },
          "revision": {
            "$ref": "#/components/schemas/Revision"
          },
          "createdAt": {
            "type": "string",
            "format": "date-time"
          },
          "updatedAt": {
            "type": "string",
            "format": "date-time"
          },
          "mode": {
            "type": "string",
            "nullable": true,
            "enum": [
              "dry_run",
              "live",
              null
            ]
          },
          "prospectCount": {
            "type": "integer",
            "minimum": 0
          },
          "stepCount": {
            "type": "integer",
            "minimum": 2,
            "maximum": 5
          }
        },
        "required": [
          "id",
          "name",
          "mailboxId",
          "status",
          "revision",
          "createdAt",
          "updatedAt",
          "mode",
          "prospectCount",
          "stepCount"
        ]
      },
      "CampaignList": {
        "type": "object",
        "properties": {
          "campaigns": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/CampaignSummary"
            }
          }
        },
        "required": [
          "campaigns"
        ]
      },
      "Templates": {
        "type": "object",
        "properties": {
          "steps": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/CampaignStep"
            }
          },
          "variables": {
            "type": "array",
            "items": {
              "type": "string",
              "enum": [
                "firstName",
                "lastName",
                "email",
                "company",
                "title"
              ]
            }
          }
        },
        "required": [
          "steps",
          "variables"
        ]
      },
      "Prospect": {
        "type": "object",
        "properties": {
          "id": {
            "$ref": "#/components/schemas/ObjectId"
          },
          "campaignId": {
            "$ref": "#/components/schemas/ObjectId"
          },
          "firstName": {
            "type": "string"
          },
          "lastName": {
            "type": "string"
          },
          "email": {
            "type": "string",
            "format": "email"
          },
          "company": {
            "type": "string"
          },
          "title": {
            "type": "string"
          },
          "status": {
            "type": "string",
            "enum": [
              "pending",
              "active",
              "replied",
              "completed",
              "failed",
              "cancelled"
            ]
          },
          "currentStep": {
            "type": "integer",
            "minimum": 0
          },
          "simulatedStep": {
            "type": "integer",
            "minimum": 0
          }
        },
        "required": [
          "id",
          "campaignId",
          "firstName",
          "lastName",
          "email",
          "company",
          "title",
          "status",
          "currentStep",
          "simulatedStep"
        ]
      },
      "ProspectPage": {
        "type": "object",
        "properties": {
          "prospects": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/Prospect"
            }
          },
          "total": {
            "type": "integer",
            "minimum": 0
          },
          "page": {
            "type": "integer",
            "minimum": 1
          },
          "limit": {
            "type": "integer",
            "minimum": 1,
            "maximum": 100
          }
        },
        "required": [
          "prospects",
          "total",
          "page",
          "limit"
        ]
      },
      "CsvImportInput": {
        "type": "object",
        "properties": {
          "csv": {
            "type": "string",
            "minLength": 1,
            "maxLength": 262144,
            "description": "CSV contents in JSON, not multipart. At most 500 rows/256 KB UTF-8; exact five headers in any order. firstName/email required, other cells may be blank. Replace sample addresses with inboxes you control."
          },
          "controlledAddressesConfirmed": {
            "type": "boolean",
            "enum": [
              true
            ]
          }
        },
        "required": [
          "csv",
          "controlledAddressesConfirmed"
        ],
        "example": {
          "csv": "firstName,lastName,email,company,title\nPerson1,Demo,recipient1@example.com,Demo Company,Engineer\nPerson2,Demo,recipient2@example.com,Demo Company,Engineer\nPerson3,Demo,recipient3@example.com,Demo Company,Engineer\nPerson4,Demo,recipient4@example.com,Demo Company,Engineer\nPerson5,Demo,recipient5@example.com,Demo Company,Engineer",
          "controlledAddressesConfirmed": true
        }
      },
      "ImportRow": {
        "type": "object",
        "properties": {
          "row": {
            "type": "integer",
            "minimum": 1
          },
          "email": {
            "type": "string",
            "description": "May be the invalid original input."
          },
          "status": {
            "type": "string",
            "enum": [
              "imported",
              "duplicate",
              "invalid"
            ]
          },
          "message": {
            "type": "string"
          }
        },
        "required": [
          "row",
          "status",
          "message"
        ]
      },
      "ImportReport": {
        "type": "object",
        "properties": {
          "totalRows": {
            "type": "integer",
            "minimum": 0
          },
          "importedCount": {
            "type": "integer",
            "minimum": 0
          },
          "duplicateCount": {
            "type": "integer",
            "minimum": 0
          },
          "invalidCount": {
            "type": "integer",
            "minimum": 0
          },
          "rows": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/ImportRow"
            }
          }
        },
        "required": [
          "totalRows",
          "importedCount",
          "duplicateCount",
          "invalidCount",
          "rows"
        ]
      },
      "ImportResponse": {
        "type": "object",
        "properties": {
          "report": {
            "$ref": "#/components/schemas/ImportReport"
          },
          "prospectCount": {
            "type": "integer",
            "minimum": 0
          }
        },
        "required": [
          "report",
          "prospectCount"
        ]
      },
      "PreviewResponse": {
        "type": "object",
        "properties": {
          "preview": {
            "type": "object",
            "properties": {
              "subject": {
                "type": "string"
              },
              "body": {
                "type": "string"
              },
              "stepNumber": {
                "type": "integer",
                "minimum": 1,
                "maximum": 5
              },
              "recipient": {
                "type": "string",
                "format": "email"
              }
            },
            "required": [
              "subject",
              "body",
              "stepNumber",
              "recipient"
            ]
          }
        },
        "required": [
          "preview"
        ]
      },
      "SelectMailboxInput": {
        "type": "object",
        "properties": {
          "revision": {
            "$ref": "#/components/schemas/Revision"
          },
          "mailboxId": {
            "$ref": "#/components/schemas/ObjectId"
          }
        },
        "required": [
          "revision",
          "mailboxId"
        ],
        "example": {
          "revision": "7f443814-f0b2-490c-8b63-4d4c1db00210",
          "mailboxId": "507f1f77bcf86cd799439011"
        }
      },
      "SelectMailboxResponse": {
        "type": "object",
        "properties": {
          "campaign": {
            "$ref": "#/components/schemas/Campaign"
          },
          "mailbox": {
            "$ref": "#/components/schemas/Mailbox"
          }
        },
        "required": [
          "campaign",
          "mailbox"
        ]
      },
      "ActivateInput": {
        "type": "object",
        "properties": {
          "revision": {
            "$ref": "#/components/schemas/Revision"
          },
          "mode": {
            "type": "string",
            "enum": [
              "dry_run",
              "live"
            ],
            "default": "dry_run",
            "description": "Immutable after activation. live sends actual email."
          },
          "controlledAddressesConfirmed": {
            "type": "boolean",
            "enum": [
              true
            ]
          }
        },
        "required": [
          "revision",
          "mode",
          "controlledAddressesConfirmed"
        ]
      },
      "JobCounts": {
        "type": "object",
        "properties": {
          "queued": {
            "type": "integer",
            "minimum": 0
          },
          "claimed": {
            "type": "integer",
            "minimum": 0
          },
          "sending": {
            "type": "integer",
            "minimum": 0
          },
          "sent": {
            "type": "integer",
            "minimum": 0
          },
          "simulated": {
            "type": "integer",
            "minimum": 0
          },
          "failed": {
            "type": "integer",
            "minimum": 0
          },
          "unknown": {
            "type": "integer",
            "minimum": 0
          },
          "cancelled": {
            "type": "integer",
            "minimum": 0
          }
        },
        "required": [
          "queued",
          "claimed",
          "sending",
          "sent",
          "simulated",
          "failed",
          "unknown",
          "cancelled"
        ]
      },
      "JobSummary": {
        "type": "object",
        "properties": {
          "id": {
            "$ref": "#/components/schemas/ObjectId"
          },
          "stepNumber": {
            "type": "integer",
            "minimum": 1,
            "maximum": 5
          },
          "recipient": {
            "type": "string"
          },
          "status": {
            "type": "string",
            "enum": [
              "queued",
              "claimed",
              "sending",
              "sent",
              "simulated",
              "failed",
              "unknown",
              "cancelled"
            ]
          },
          "attempts": {
            "type": "integer",
            "minimum": 0
          },
          "dueAt": {
            "type": "string",
            "format": "date-time"
          },
          "completedAt": {
            "type": "string",
            "nullable": true,
            "format": "date-time"
          },
          "lastError": {
            "type": "string",
            "nullable": true
          }
        },
        "required": [
          "id",
          "stepNumber",
          "recipient",
          "status",
          "attempts",
          "dueAt",
          "completedAt",
          "lastError"
        ]
      },
      "Quota": {
        "type": "object",
        "properties": {
          "used": {
            "type": "integer",
            "minimum": 0
          },
          "limit": {
            "type": "integer",
            "minimum": 1
          },
          "day": {
            "type": "string",
            "format": "date"
          },
          "resetsAt": {
            "type": "string",
            "format": "date-time"
          }
        },
        "required": [
          "used",
          "limit",
          "day",
          "resetsAt"
        ],
        "nullable": true,
        "description": "Sender + UTC day + mode reservations. Separate live/simulated counters; reset 00:00 UTC (05:30 IST)."
      },
      "SendingReport": {
        "type": "object",
        "properties": {
          "mode": {
            "type": "string",
            "nullable": true,
            "enum": [
              "dry_run",
              "live",
              null
            ]
          },
          "counts": {
            "$ref": "#/components/schemas/JobCounts"
          },
          "jobs": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/JobSummary"
            },
            "maxItems": 50
          },
          "nextDueAt": {
            "type": "string",
            "nullable": true,
            "format": "date-time"
          },
          "quota": {
            "$ref": "#/components/schemas/Quota"
          }
        },
        "required": [
          "mode",
          "counts",
          "jobs",
          "nextDueAt",
          "quota"
        ]
      },
      "SendingResponse": {
        "type": "object",
        "properties": {
          "campaign": {
            "$ref": "#/components/schemas/Campaign"
          },
          "report": {
            "$ref": "#/components/schemas/SendingReport"
          },
          "mailbox": {
            "$ref": "#/components/schemas/NullableMailbox"
          }
        },
        "required": [
          "campaign",
          "report",
          "mailbox"
        ]
      },
      "Workers": {
        "type": "object",
        "properties": {
          "online": {
            "type": "boolean"
          },
          "liveOnline": {
            "type": "boolean"
          },
          "lastSeenAt": {
            "type": "string",
            "nullable": true,
            "format": "date-time"
          }
        },
        "required": [
          "online",
          "liveOnline",
          "lastSeenAt"
        ]
      },
      "SendingConfig": {
        "type": "object",
        "properties": {
          "liveEnabled": {
            "type": "boolean",
            "description": "API allows live when DRY_RUN=false, Nylas configured and webhook secret installed."
          },
          "repliesReady": {
            "type": "boolean"
          },
          "dailyLimit": {
            "type": "integer",
            "minimum": 1
          },
          "maxAttempts": {
            "type": "integer",
            "minimum": 1
          },
          "pollMs": {
            "type": "integer",
            "minimum": 250
          },
          "workers": {
            "$ref": "#/components/schemas/Workers"
          },
          "connectedMailboxes": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/Mailbox"
            }
          }
        },
        "required": [
          "liveEnabled",
          "repliesReady",
          "dailyLimit",
          "maxAttempts",
          "pollMs",
          "workers",
          "connectedMailboxes"
        ]
      },
      "Classification": {
        "type": "string",
        "enum": [
          "INTERESTED",
          "NOT_INTERESTED",
          "OOO_AUTOMATED",
          "OTHER"
        ]
      },
      "InboxReply": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string",
            "pattern": "^[a-f0-9]{64}$"
          },
          "campaignId": {
            "$ref": "#/components/schemas/ObjectId"
          },
          "campaignName": {
            "type": "string"
          },
          "prospectId": {
            "$ref": "#/components/schemas/ObjectId"
          },
          "sender": {
            "type": "string"
          },
          "senderName": {
            "type": "string"
          },
          "mailboxEmail": {
            "type": "string"
          },
          "subject": {
            "type": "string"
          },
          "bodyText": {
            "type": "string"
          },
          "classification": {
            "$ref": "#/components/schemas/Classification"
          },
          "receivedAt": {
            "type": "string",
            "format": "date-time"
          }
        },
        "required": [
          "id",
          "campaignId",
          "campaignName",
          "prospectId",
          "sender",
          "senderName",
          "mailboxEmail",
          "subject",
          "bodyText",
          "classification",
          "receivedAt"
        ]
      },
      "InboxPage": {
        "type": "object",
        "properties": {
          "replies": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/InboxReply"
            }
          },
          "total": {
            "type": "integer",
            "minimum": 0
          },
          "page": {
            "type": "integer",
            "minimum": 1
          },
          "limit": {
            "type": "integer",
            "minimum": 1,
            "maximum": 50
          }
        },
        "required": [
          "replies",
          "total",
          "page",
          "limit"
        ]
      },
      "InboxAttention": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string",
            "pattern": "^[a-f0-9]{64}$"
          },
          "status": {
            "type": "string",
            "enum": [
              "retry",
              "review",
              "failed"
            ]
          },
          "subject": {
            "type": "string"
          },
          "lastError": {
            "type": "string",
            "nullable": true
          },
          "blocksSending": {
            "type": "boolean"
          },
          "matched": {
            "type": "boolean"
          },
          "updatedAt": {
            "type": "string",
            "format": "date-time"
          }
        },
        "required": [
          "id",
          "status",
          "subject",
          "lastError",
          "blocksSending",
          "matched",
          "updatedAt"
        ]
      },
      "InboxStatus": {
        "type": "object",
        "properties": {
          "configured": {
            "type": "boolean",
            "description": "Secret installed; not independent proof of actual notification delivery."
          },
          "endpoint": {
            "type": "string",
            "nullable": true,
            "format": "uri"
          },
          "pending": {
            "type": "integer",
            "minimum": 0
          },
          "needsReview": {
            "type": "integer",
            "minimum": 0
          },
          "blocked": {
            "type": "integer",
            "minimum": 0
          },
          "lastReceivedAt": {
            "type": "string",
            "nullable": true,
            "format": "date-time"
          },
          "lastMatchedAt": {
            "type": "string",
            "nullable": true,
            "format": "date-time"
          },
          "events": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/InboxAttention"
            },
            "maxItems": 10
          }
        },
        "required": [
          "configured",
          "endpoint",
          "pending",
          "needsReview",
          "blocked",
          "lastReceivedAt",
          "lastMatchedAt",
          "events"
        ]
      },
      "DismissInput": {
        "type": "object",
        "properties": {
          "confirmUnrelated": {
            "type": "boolean",
            "enum": [
              true
            ],
            "description": "Confirm an unmatched event is unrelated; new sends may resume."
          }
        },
        "required": [
          "confirmUnrelated"
        ],
        "example": {
          "confirmUnrelated": true
        }
      },
      "NullableMailbox": {
        "type": "object",
        "properties": {
          "id": {
            "$ref": "#/components/schemas/ObjectId"
          },
          "email": {
            "type": "string",
            "format": "email"
          },
          "provider": {
            "type": "string",
            "example": "google"
          },
          "status": {
            "type": "string",
            "enum": [
              "connected",
              "needs_reauth",
              "disconnecting",
              "disconnected"
            ]
          },
          "connectedAt": {
            "type": "string",
            "format": "date-time"
          },
          "lastCheckedAt": {
            "type": "string",
            "format": "date-time"
          }
        },
        "required": [
          "id",
          "email",
          "provider",
          "status",
          "connectedAt",
          "lastCheckedAt"
        ],
        "nullable": true
      },
      "DashboardTotals": {
        "type": "object",
        "properties": {
          "prospects": {
            "type": "integer",
            "minimum": 0
          },
          "sent": {
            "type": "integer",
            "minimum": 0
          },
          "replies": {
            "type": "integer",
            "minimum": 0
          },
          "interested": {
            "type": "integer",
            "minimum": 0
          },
          "failed": {
            "type": "integer",
            "minimum": 0
          },
          "activeCampaigns": {
            "type": "integer",
            "minimum": 0
          },
          "simulated": {
            "type": "integer",
            "minimum": 0
          },
          "unconfirmed": {
            "type": "integer",
            "minimum": 0
          }
        },
        "required": [
          "prospects",
          "sent",
          "replies",
          "interested",
          "failed",
          "activeCampaigns",
          "simulated",
          "unconfirmed"
        ],
        "description": "sent/failed are live jobs; replies count distinct matched messages; simulations and unknown sends stay separate."
      },
      "DashboardResponse": {
        "type": "object",
        "properties": {
          "totals": {
            "$ref": "#/components/schemas/DashboardTotals"
          }
        },
        "required": [
          "totals"
        ]
      },
      "MessageAddress": {
        "type": "object",
        "properties": {
          "email": {
            "type": "string",
            "format": "email"
          },
          "name": {
            "type": "string"
          }
        },
        "required": [
          "email"
        ]
      },
      "MessageHeader": {
        "type": "object",
        "properties": {
          "name": {
            "type": "string"
          },
          "value": {
            "type": "string"
          }
        },
        "required": [
          "name",
          "value"
        ]
      },
      "NylasMessage": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string"
          },
          "grant_id": {
            "type": "string"
          },
          "thread_id": {
            "type": "string"
          },
          "reply_to_message_id": {
            "type": "string"
          },
          "from": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/MessageAddress"
            }
          },
          "to": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/MessageAddress"
            }
          },
          "subject": {
            "type": "string"
          },
          "body": {
            "type": "string"
          },
          "snippet": {
            "type": "string"
          },
          "headers": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/MessageHeader"
            }
          },
          "date": {
            "type": "integer",
            "minimum": 0,
            "description": "Unix seconds."
          }
        },
        "required": [
          "id"
        ],
        "description": "Illustrative Nylas object. A grant ID is required here or in data.grant_id. Truncated events can be enriched."
      },
      "NylasNotification": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string"
          },
          "type": {
            "type": "string",
            "example": "message.created",
            "description": "Handles message.created, message.updated and their .truncated forms. Other signed types are ignored."
          },
          "data": {
            "type": "object",
            "properties": {
              "grant_id": {
                "type": "string"
              },
              "object": {
                "$ref": "#/components/schemas/NylasMessage"
              }
            },
            "required": [
              "object"
            ]
          }
        },
        "required": [
          "type",
          "data"
        ]
      },
      "WebhookAccepted": {
        "type": "object",
        "properties": {
          "status": {
            "type": "string",
            "enum": [
              "accepted"
            ]
          },
          "duplicate": {
            "type": "boolean"
          },
          "matched": {
            "type": "boolean"
          }
        },
        "required": [
          "status",
          "duplicate",
          "matched"
        ]
      },
      "WebhookIgnored": {
        "type": "object",
        "properties": {
          "status": {
            "type": "string",
            "enum": [
              "ignored"
            ]
          }
        },
        "required": [
          "status"
        ]
      }
    }
  }
};
