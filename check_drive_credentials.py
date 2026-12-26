r"""Check a Google credentials JSON before wiring it into TPH MEDIA.

    python check_drive_credentials.py "C:\path\tph-drive.json"
    python check_drive_credentials.py "C:\path\tph-drive.json" --list

Without ``--list`` this only reads the file locally: it tells you which kind
of key it is, what is missing, and (for a service account) the email you must
share the Drive folder with. With ``--list`` it actually signs in and lists
the folders the credentials can see — which also proves the Drive API is
enabled and the folder is shared correctly.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

SCOPES = ["https://www.googleapis.com/auth/drive.readonly"]
SA_FIELDS = (
    "type",
    "project_id",
    "private_key_id",
    "private_key",
    "client_email",
    "token_uri",
)


def load(path: Path) -> dict[str, Any]:
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
    except FileNotFoundError:
        raise SystemExit(f"File not found: {path}") from None
    except (OSError, ValueError) as exc:
        raise SystemExit(f"Could not read {path} as JSON: {exc}") from exc
    if not isinstance(data, dict):
        raise SystemExit(f"{path} must contain a JSON object.")
    return data


def check(data: dict[str, Any], path: Path) -> str:
    """Print what this key is and return its kind."""
    if data.get("type") == "service_account":
        missing = [key for key in SA_FIELDS if not data.get(key)]
        if missing:
            raise SystemExit(f"Service-account key is missing: {', '.join(missing)}")
        email = data["client_email"]
        print("Kind:       service account")
        print(f"Project:    {data['project_id']}")
        print(f"Share with: {email}  (Viewer on your Drive folder)")
        print("In the app: paste this JSON's path into Settings ▸ Google Drive Sync.")
        return "service_account"

    for wrapper in ("installed", "web"):
        client = data.get(wrapper)
        if isinstance(client, dict):
            missing = [
                key for key in ("client_id", "client_secret", "auth_uri", "token_uri")
                if not client.get(key)
            ]
            if missing:
                raise SystemExit(f"OAuth client is missing: {', '.join(missing)}")
            print("Kind:       OAuth installed-app client")
            print(f"Client ID:  {client['client_id'][:20]}…")
            print("First sync opens a browser; the token is cached beside this file.")
            print(
                "In the app: paste this JSON's path into Settings ▸ Google Drive Sync."
            )
            return wrapper

    raise SystemExit(
        "Unrecognised JSON. Use a service-account key or an OAuth client-secret "
        "JSON downloaded from Google Cloud Console."
    )


def credentials_for(data: dict[str, Any], path: Path, kind: str) -> Any:
    try:
        if kind == "service_account":
            from google.oauth2 import service_account

            return service_account.Credentials.from_service_account_file(
                str(path), scopes=SCOPES
            )

        from google.auth.transport.requests import Request
        from google.oauth2.credentials import Credentials
        from google_auth_oauthlib.flow import InstalledAppFlow

        from app.services.drive_sync import oauth_browser

        token = path.with_name(f"{path.stem}.token.json")
        result = None
        if token.is_file():
            result = Credentials.from_authorized_user_file(str(token), SCOPES)
        if result is None or not result.valid:
            if result and result.expired and result.refresh_token:
                result.refresh(Request())
            else:
                flow = InstalledAppFlow.from_client_secrets_file(str(path), SCOPES)
                result = flow.run_local_server(
                    port=0, prompt="consent", browser=oauth_browser()
                )
            token.write_text(result.to_json(), encoding="utf-8")
        return result
    except ImportError as exc:
        raise SystemExit(
            "Missing packages: pip install google-api-python-client "
            "google-auth-oauthlib"
        ) from exc
    except Exception as exc:
        raise SystemExit(f"Sign-in failed: {exc}") from exc


def list_folders(data: dict[str, Any], path: Path, kind: str) -> None:
    credentials = credentials_for(data, path, kind)
    try:
        from googleapiclient.discovery import build
    except ImportError as exc:
        raise SystemExit(
            "Missing package: pip install google-api-python-client"
        ) from exc
    try:
        service = build("drive", "v3", credentials=credentials, cache_discovery=False)
        response = (
            service.files()
            .list(
                q="mimeType = 'application/vnd.google-apps.folder' and trashed = false",
                fields="files(id, name)",
                pageSize=50,
            )
            .execute()
        )
    except Exception as exc:
        raise SystemExit(f"Drive API call failed: {exc}") from exc

    folders = response.get("files", [])
    if not folders:
        print("\nNo folders visible. For a service account, share the folder with the")
        print("email printed above; for OAuth, sign in with the account that owns it.")
        return
    print("\nFolders this key can see:")
    for folder in folders:
        print(f"  {folder['name']}  ->  {folder['id']}")
    print(
        "\nPaste the folder ID (or its share link) into Settings ▸ Google Drive Sync."
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("credentials", type=Path, help="path to the Google JSON key")
    parser.add_argument(
        "--list", action="store_true", help="sign in and list visible Drive folders"
    )
    args = parser.parse_args()

    data = load(args.credentials)
    kind = check(data, args.credentials)
    if args.list:
        list_folders(data, args.credentials, kind)


if __name__ == "__main__":
    main()
