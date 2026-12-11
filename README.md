# HA TRAM

現場用的靜態網頁工具：從房屋署／合約 **Tree Inventory Record（Form 1 Excel）** 抽出常用欄位，方便喺 iPad mini + Apple Pencil 上檢查同修改，再**只匯出有改動的列**。

開啟：[https://davychan188.github.io/ha-tram/](https://davychan188.github.io/ha-tram/?v=3)

版面同操作方式跟住 [Tree Assessment Schedule](https://davychan188.github.io/field-tree-schedule/?v=17)。HA TRAM 專門處理已有嘅 Inventory Excel。資料只喺你嘅瀏覽器處理，唔會上載到伺服器。

## 點樣用

1. 用 **Safari** 打開上面嘅連結。可撳分享 → **加入主畫面**，之後當 App 用。
2. 在「設定 > Apple Pencil」開啟 **Scribble（隨手寫）**。
3. 撳 **匯入 Excel**，或拖放 `.xlsx` 到頁面。
4. **撳 # 序號**即標記該行為完成（綠色）。已完成並剔選「鎖定已完成」時，要先解鎖先可以再改或取消完成。
5. **H／S／DBH**：撳入格就準備取代原本數字（下一個鍵直接寫新值，唔會加喺舊數字後面）。完成時如果冇輸入，會還原原本數字，**唔可以清空**。
6. **Cavity** 來自 Form 1 嘅 Cavity 欄（YES／NO），表內以 Y／N 顯示。
7. **Remarks** 可多選官方缺陷名單（同 Tree Assessment 官方缺陷清單），並可加短註。常用項（例如 Leaning、Wilting、Decay on trunk）喺快捷掣。
8. 改過嘅儲存格會標示。Triage 欄跟淺黃／淺橙填色。種植位置用簡寫：RP、SL、TP、KP、KP(C)。品種只顯示中文名；Health／Form 同一格（例如 `F / P`）。
9. iPad mini 直向一頁會顯示全部欄（#、No.、Species、H、S、DBH、Cav、Triage、Loc、H/F、Remarks），唔使左右掃。多棵樹仍可翻頁（每頁可選 30、50 或 100 棵）。
10. 填完記得 **匯出改動 Excel**（只含有改動的列；冇 Remedial 欄）。改錯可以撳 **上一步**。

## 資料儲存

匯入同改動會自動寫入瀏覽器 localStorage。Safari／iPad 右滑返回唔會再用空白舊畫面蓋過新資料。請仍定期 **匯出改動 Excel** 做備份。清除網站資料、私人模式結束、或儲存被封鎖時，資料仍可能冇。
