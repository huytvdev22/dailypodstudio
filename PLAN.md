Có. Hướng phù hợp nhất là tách thành **hai tầng cấu hình**:

1. **Mẫu workflow dùng lại**, lưu trong dữ liệu ứng dụng.
2. **Cấu hình workflow của riêng dự án**, lưu trong `project.json`.

Như vậy, sau khi cấu hình chuẩn ở bước 1, bạn có thể bấm **Lưu thành mẫu**. Khi tạo project khác, chỉ cần chọn mẫu đó để khởi tạo danh sách tác vụ, thứ tự, mapping và file đầu ra.

Annotation 1 Phần `variables` không nên được định nghĩa cố định như ví dụ trước. Danh sách biến phải được **tự động tổng hợp từ các biến xuất hiện trong prompt của những tác vụ được chọn ở bước 1**. Project chỉ lưu giá trị và mapping tương ứng với tập biến động đó.

# 1. Phân chia dữ liệu

## Mẫu workflow dùng chung

Mẫu lưu những phần có thể tái sử dụng:

- Các kịch bản được chọn.
- Thứ tự kịch bản.
- Mapping biến mặc định.
- Mapping file đầu vào.
- Mapping file đầu ra.
- Tên biến dự án cần nhập.
- Kiểu dữ liệu, nhãn và giá trị mặc định của biến.
- Tags và mô tả phục vụ tìm kiếm.
- Quy tắc tách output nếu một prompt tạo nhiều file.

Mẫu **không lưu**:

- Nội dung script của project hiện tại.
- Nội dung SRT.
- Ảnh, audio hoặc video.
- Đường dẫn tuyệt đối.
- Giá trị chủ đề cụ thể của project.
- Trạng thái chạy của project.

## `project.json`

Project lưu một bản cấu hình đã được áp dụng:

- ID mẫu đã dùng.
- Phiên bản schema của mẫu.
- Danh sách tác vụ của project.
- Giá trị biến cụ thể.
- Mapping đã tùy chỉnh riêng.
- Danh sách file logic và relative path.
- Thứ tự tác vụ hiện tại.

Sau khi tạo project, project không phụ thuộc trực tiếp vào file mẫu. Project giữ một **snapshot cấu hình**, nên sửa mẫu sau này không tự làm thay đổi các project cũ.

# 2. Lưu mẫu ở đâu?

Vì mẫu cần dùng lại giữa nhiều project, không nên đặt trong thư mục của một project cụ thể.

Nên lưu trong thư mục dữ liệu ứng dụng, ví dụ:

```text
<userData>/
└─ workflow-templates/
   ├─ podcast-standard.json
   ├─ podcast-short.json
   └─ podcast-multilingual.json
```

Trên Windows, Electron sẽ đặt `<userData>` trong thư mục dữ liệu của ứng dụng. Ứng dụng nên resolve vị trí bằng:

```js
app.getPath('userData')
```

Không nên hard-code đường dẫn Windows.

Ngoài ra có thể hỗ trợ:

```text
Xuất mẫu → một file .json
Nhập mẫu → chọn file .json
```

Nhờ đó người dùng có thể:

- Sao lưu mẫu.
- Chuyển mẫu sang máy khác.
- Chia sẻ cho thành viên khác.
- Đưa mẫu vào Git nếu muốn quản lý thủ công.

# 3. Cấu trúc mẫu workflow

Ví dụ:

```json
{
  "schemaVersion": 1,
  "templateId": "podcast-standard",
  "name": "Podcast tiêu chuẩn",
  "description": "Pipeline từ script gốc đến subtitle, YouTube và blog",
  "tags": [
    "podcast",
    "youtube",
    "multilingual"
  ],
  "createdAt": "2026-11-02T10:00:00+07:00",
  "updatedAt": "2026-11-02T10:00:00+07:00",

  "files": {
    "original_script": {
      "label": "Script gốc",
      "path": "script/script-original.md",
      "kind": "text"
    },
    "expressive_script": {
      "label": "Script biểu cảm",
      "path": "script/script-expressive.md",
      "kind": "text"
    },
    "capcut_subtitle": {
      "label": "SRT từ CapCut",
      "path": "subtitles/subtitle-capcut.srt",
      "kind": "subtitle"
    },
    "final_subtitle": {
      "label": "SRT final",
      "path": "subtitles/subtitle-final.srt",
      "kind": "subtitle"
    },
    "youtube_metadata": {
      "label": "Metadata YouTube",
      "path": "youtube/metadata.md",
      "kind": "text"
    },
    "blog_article": {
      "label": "Bài blog HTML",
      "path": "blog/article.html",
      "kind": "html"
    }
  },

  "tasks": [
    {
      "id": "create-original-script",
      "scenarioId": "scenario-create-original-script",
      "order": 1,
      "enabled": true,
      "inputMappings": {
        "topic": {
          "source": "project-variable",
          "key": "topic"
        },
        "language": {
          "source": "project-variable",
          "key": "language"
        }
      },
      "outputs": {
        "result": {
          "fileKey": "original_script"
        }
      }
    },
    {
      "id": "create-expressive-script",
      "scenarioId": "scenario-create-expressive-script",
      "order": 2,
      "enabled": true,
      "inputMappings": {
        "original_script": {
          "source": "project-file",
          "fileKey": "original_script"
        }
      },
      "outputs": {
        "result": {
          "fileKey": "expressive_script"
        }
      }
    }
  ]
}
```

# 4. Biến động theo prompt

Khi người dùng thêm một kịch bản ở bước 1, ứng dụng đọc các placeholder trong prompt.

Ví dụ prompt:

```text
Hãy tạo một kịch bản podcast về {{topic}}.

Ngôn ngữ: {{language}}
Thời lượng: {{target_duration}}
Đối tượng: {{audience}}
```

Ứng dụng tự phát hiện:

```text
topic
language
target_duration
audience
```

Sau đó bước 1 yêu cầu cấu hình từng biến:

```text
topic
→ Biến của project: Chủ đề

language
→ Biến của project: Ngôn ngữ

target_duration
→ Biến của project: Thời lượng mục tiêu

audience
→ Biến của project: Đối tượng người nghe
```

Nếu prompt có:

```text
{{original_script}}
```

người dùng mapping:

```text
original_script
→ File dự án: Script gốc
```

Vì vậy `variables` trong project là kết quả của các mapping được chọn, không phải danh sách thuộc tính cố định.

Ví dụ project này có thể sinh:

```json
{
  "variables": {
    "topic": {
      "label": "Chủ đề",
      "type": "text",
      "value": ""
    },
    "language": {
      "label": "Ngôn ngữ",
      "type": "select",
      "value": "vi"
    },
    "target_duration": {
      "label": "Thời lượng mục tiêu",
      "type": "number",
      "value": 15
    },
    "audience": {
      "label": "Đối tượng người nghe",
      "type": "text",
      "value": ""
    }
  }
}
```

Một template khác không dùng `audience` thì không có biến đó.

# 5. Nên lưu định nghĩa biến ở đâu?

Có hai phần khác nhau:

## Trong template

Lưu định nghĩa mặc định:

```json
{
  "variableDefinitions": {
    "topic": {
      "label": "Chủ đề",
      "type": "textarea",
      "required": true,
      "defaultValue": ""
    },
    "language": {
      "label": "Ngôn ngữ",
      "type": "select",
      "required": true,
      "defaultValue": "vi",
      "options": [
        {
          "value": "vi",
          "label": "Tiếng Việt"
        },
        {
          "value": "en",
          "label": "English"
        }
      ]
    }
  }
}
```

## Trong project

Chỉ lưu giá trị cụ thể và các tùy chỉnh cần thiết:

```json
{
  "variables": {
    "topic": "Lịch sử hình thành cà phê",
    "language": "vi"
  }
}
```

Không cần sao chép toàn bộ option của dropdown vào mỗi project nếu project đang tham chiếu template. Tuy nhiên, nếu muốn project hoàn toàn độc lập với template, có thể lưu snapshot:

```json
{
  "variableDefinitions": {
    "...": "..."
  },
  "variables": {
    "...": "..."
  }
}
```

Mình khuyên dùng snapshot vì:

- Xóa template không làm project hỏng.
- Sửa template không làm giao diện project cũ thay đổi.
- Project có thể mở trên máy khác dù máy đó chưa có template.

# 6. Luồng “Lưu thành mẫu”

Sau khi cấu hình xong bước 1:

```text
Danh sách tác vụ
+ thứ tự
+ mapping đầu vào
+ mapping đầu ra
+ định nghĩa biến động
+ file keys
```

Người dùng bấm:

```text
[Lưu thành mẫu]
```

Hộp thoại:

```text
Tên mẫu
Podcast tiêu chuẩn

Mô tả
Pipeline đầy đủ cho video podcast dài

Tags
podcast, youtube, subtitle

Phạm vi
● Mẫu cá nhân trên máy này
○ Xuất thành tệp để chia sẻ
```

Ứng dụng kiểm tra trước khi lưu:

- Mọi placeholder đều đã mapping.
- Mọi output đều có file đích.
- Không có hai output ghi cùng file, trừ khi được cho phép.
- Relative path hợp lệ.
- Không có tác vụ trùng ID.
- Thứ tự tác vụ hợp lệ.
- `scenarioId` còn tồn tại trong thư viện.

# 7. Tạo project mới từ mẫu

Khi tạo project mới, bước 1 có thể bắt đầu bằng:

```text
Thiết lập project

○ Project trống
● Tạo từ mẫu

Mẫu:
[Podcast tiêu chuẩn ▼]
```

Sau khi chọn mẫu:

1. Copy `files`.
2. Copy `tasks`.
3. Copy `variableDefinitions`.
4. Tạo `variables` từ các default value.
5. Sinh ID riêng cho các task instance nếu cần.
6. Lưu snapshot vào `project.json`.
7. Không tạo file nội dung rỗng nếu chưa cần.
8. Hiển thị form các biến bắt buộc.

Ví dụ:

```text
Mẫu: Podcast tiêu chuẩn

Thông tin cần nhập
Chủ đề              [________________]
Ngôn ngữ            [Tiếng Việt ▼]
Thời lượng          [15]
Đối tượng người nghe[________________]

[Tạo dự án]
```

# 8. Khi cập nhật mẫu

Không nên tự động thay đổi project cũ.

Nên có ba hành vi:

## Lưu thay đổi vào riêng project

```text
[Áp dụng]
```

Chỉ cập nhật `project.json`.

## Lưu thành mẫu mới

```text
[Lưu thành mẫu mới]
```

Ví dụ:

```text
Podcast tiêu chuẩn - đa ngôn ngữ
```

## Cập nhật mẫu gốc

```text
[Cập nhật mẫu hiện tại]
```

Phải cảnh báo:

```text
Thao tác này chỉ ảnh hưởng các project được tạo sau này.
Các project hiện có không tự động thay đổi.
```

Đây là hành vi an toàn và dễ dự đoán.

# 9. Tìm kiếm và thư viện mẫu

Danh sách mẫu nên hỗ trợ:

- Tìm theo tên.
- Tìm theo mô tả.
- Tìm theo tag.
- Hiển thị số tác vụ.
- Hiển thị ngày cập nhật.
- Nhân bản.
- Đổi tên.
- Xuất.
- Xóa.

Ví dụ:

```text
Mẫu workflow                         [Tìm kiếm...]

Podcast tiêu chuẩn
7 tác vụ · Script → Audio → SRT → YouTube → Blog

Podcast ngắn
4 tác vụ · Script → Audio → YouTube

Podcast đa ngôn ngữ
8 tác vụ · Có dịch SRT
```

# 10. Quan hệ giữa thư viện prompt và template

Nên tách ba khái niệm:

```text
Prompt/Scenario Library
        ↓ được chọn vào
Workflow Template
        ↓ được áp dụng vào
Project
```

## Prompt/Scenario Library

Chứa nội dung prompt gốc:

```text
scenario-create-original-script
scenario-create-expressive-script
scenario-finalize-subtitle
```

## Workflow Template

Chứa:

- Scenario nào được chọn.
- Thứ tự.
- Mapping.
- Output.
- Biến động.
- File logic.

## Project

Chứa:

- Snapshot của workflow đã áp dụng.
- Giá trị biến thật.
- File thật của dự án.
- Tùy chỉnh riêng của project.

# 11. Nếu prompt thay đổi biến sau này

Ví dụ prompt ban đầu dùng:

```text
{{topic}}
{{language}}
```

Sau đó prompt được sửa thành:

```text
{{topic}}
{{language}}
{{audience}}
```

Khi mở template hoặc project, ứng dụng chạy kiểm tra placeholder:

```text
Prompt có biến mới chưa được mapping:
audience
```

Giao diện đánh dấu tác vụ:

```text
Cấu hình chưa hoàn chỉnh
```

Người dùng phải mapping biến mới trước khi chạy.

Nếu prompt bỏ `language`, mapping cũ trở thành:

```text
Mapping không còn được sử dụng
```

Có thể cung cấp nút:

```text
[Xóa mapping thừa]
```

# 12. Khuyến nghị thiết kế cuối cùng

Nên có hai loại file JSON cấu hình:

## Toàn ứng dụng

```text
<userData>/workflow-templates/*.json
```

Đây là thư viện mẫu dùng lại giữa project.

## Trong mỗi project

```text
project.json
```

Đây vẫn là **file cấu hình duy nhất bên trong project**.

Không cần thêm:

```text
workflow.json
*.meta.json
revision.json
```

Các file nội dung vẫn là file đơn lẻ và được ghi đè trực tiếp khi lưu.

## Kết luận

Bước 1 sau khi cấu hình chuẩn nên có hai nút riêng:

```text
[Lưu cấu hình cho dự án]
[Lưu thành mẫu dùng lại]
```

- **Lưu cấu hình cho dự án** ghi snapshot vào `project.json`.
- **Lưu thành mẫu dùng lại** ghi template vào thư mục dữ liệu ứng dụng.
- Project mới có thể chọn mẫu, nhập các biến động được phát hiện từ prompt và bắt đầu sử dụng.
- Biến không được hard-code. Biến được phát hiện từ placeholder trong prompt rồi mapping tại bước 1.
- Sửa template không tự thay đổi project cũ.
- Project vẫn chỉ có duy nhất một file cấu hình là `project.json`.