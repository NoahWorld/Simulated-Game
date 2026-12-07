# 北岭林场

驾驶采伐机放倒标记木，送料、去枝、截段；再驾驶集材机逐根装车，把原木交到林道尽头的楞场。第一班的交付目标为六根原木。

![北岭林场的采伐机和集材机](dist/assets/shift-preview.webp)

## 试玩

在本项目目录运行 `python3 -m http.server 8000 --bind 127.0.0.1 --directory dist`，然后选择[第一人称驾驶室](http://127.0.0.1:8000/?view=first)或[第三人称车外视角](http://127.0.0.1:8000/?view=third)。

| 动作 | 按键或手势 |
| --- | --- |
| 夹持伐倒、送料截段、抓取装车或卸车 | E，根据当前工序执行 |
| 换乘采伐机或集材机 | Tab |
| 前进、后退、左转、右转 | W、S、A、D |
| 拉起或释放手刹 | P |
| 回转、伸收、升降吊臂 | J/L、I/K、R/F |
| 切换第一、第三人称 | V |
| 车外环视与缩放 | 拖动，滚轮或双指捏合 |

## 工程

两台机械分别保存在[采伐机](models/harvester.blend)和[集材机](models/forwarder.blend)中。[建模脚本](models/forestry.py)生成机械，[dist/js](dist/js/)实现地形、采运流程与镜头。贴图和全景的出处见[素材表](dist/assets/forest-sources.txt)。
