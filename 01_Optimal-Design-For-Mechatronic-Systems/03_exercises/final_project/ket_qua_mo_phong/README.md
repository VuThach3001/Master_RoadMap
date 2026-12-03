# Kết quả chạy notebook PI DC motor

Đây là dữ liệu mô phỏng tổng hợp theo kịch bản của đề cương, không phải đo phần cứng. Đề tài đã được giảng viên duyệt; kết quả vẫn chỉ là mô phỏng.

- `summary.json`: cấu hình, phiên bản thư viện, các kiểm tra, mô hình được chọn và kết quả thiết kế.
- `dataset.csv`: 600 mẫu, nhãn train/validation/test và tính hợp lệ.
- `physics_grid.csv`, `constraint_rejections.csv`: khảo sát vật lý 31 × 31; số vi phạm từng ràng buộc có thể trùng nhau.
- `validation_search.csv`, `metrics.csv`: chọn mô hình bằng validation; MAE và R² trên test.
- `optima.csv`, `verified_candidates.csv`: giữ kết quả AI ban đầu.
- `comparison.csv`: 12 dòng so sánh baseline, ai_best (toàn bộ ứng viên AI hợp lệ), grid_best và final theo ba trọng số.
- `final_recommendations.csv`: khuyến nghị tốt nhất trong hợp các ứng viên đã kiểm chứng; không chứng minh tối ưu toàn cục.
- `final_candidates.csv`: hợp ứng viên vật lý đã khử trùng thông số.
- `refinement_checks.csv`: kiểm tra dt 0,002 và 0,001 s ở từng khuyến nghị cuối.
- `response_traces.csv`: đường tốc độ, dòng điện, điện áp và sai số theo thời gian.
- `00`–`07` PNG: sơ đồ hệ thống và hình xuất 180 dpi với trục và đơn vị để dùng trong báo cáo.

Để tái lập: mở `2670014_NguyenBaVuThach_FinalProject.ipynb`, giữ nguyên ô CONFIG, chọn Run all. Dữ liệu số tái lập với seed 42 trong cùng môi trường; thời gian chạy có thể thay đổi. Báo cáo cuối cần ghi các giả định, phiên bản thư viện, kiểm chứng vật lý và khai báo hỗ trợ AI.

Hình bổ sung cho báo cáo:
- `08_objective_predictions.png` và `test_predictions.csv`: so sánh hai mục tiêu trên 90 mẫu test; các MAE/R² đã đối chiếu khớp bảng metrics. Tái lập bằng `python tao_hinh_du_doan.py` ở thư mục bộ nộp sau khi chạy notebook.
- `09_speed_responses.png`: hình tốc độ rút gọn từ response_traces.csv; tái lập bằng `python tao_hinh_dap_ung.py`.
Hai script bổ sung chỉ trình bày hoặc tái lập dự đoán từ cấu hình đã chọn, không điều chỉnh siêu tham số.
