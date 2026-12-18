using System;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Threading;

namespace MomoPetApp
{
    public partial class PetController
    {
        StudioSplash studioSplash;

        void ShowStudioSplash()
        {
            if (exiting || studioSplash != null) return;
            try
            {
                studioSplash = new StudioSplash(this);
                studioSplash.Show();
            }
            catch { studioSplash = null; }
        }

        void CloseStudioSplash()
        {
            CloseStudioSplash(0);
        }

        void CloseStudioSplash(int delayMs)
        {
            StudioSplash splash = studioSplash;
            if (splash == null) return;
            try { splash.CloseAfter(delayMs); }
            catch { studioSplash = null; }
        }

        internal void ForgetStudioSplash(StudioSplash splash)
        {
            if (ReferenceEquals(studioSplash, splash)) studioSplash = null;
        }
    }

    // 打开博道电商工作台时先唤起一个和平台同尺寸的白底窗口，画面静止，只有底部进度条在走。
    sealed class StudioSplash
    {
        const double PreferredWidth = 1440;
        const double PreferredHeight = 900;
        const double TrackWidth = 260;
        const double TrackHeight = 2;
        const double SweepWidth = 78;
        const int MinimumVisibleMs = 800;
        // 锁底线的安全关闭：比 RetentionStudio 的打开总时限（60 秒）略长，正常收尾由看门狗/后台结果负责。
        const int SafetyCloseMs = 65000;

        readonly Window window;
        readonly DispatcherTimer safetyTimer;
        readonly DispatcherTimer closeTimer;
        readonly int shownAt;
        bool closing;

        internal StudioSplash(PetController owner)
        {
            shownAt = Environment.TickCount;

            Rect work = SystemParameters.WorkArea;
            double width = Math.Min(PreferredWidth, Math.Max(720, work.Width - 60));
            double height = Math.Min(PreferredHeight, Math.Max(460, work.Height - 60));

            var stage = new Grid();

            var logo = new Image
            {
                Stretch = Stretch.Uniform,
                HorizontalAlignment = HorizontalAlignment.Center,
                VerticalAlignment = VerticalAlignment.Center,
                MaxWidth = Math.Min(880, width * 0.62)
            };
            RenderOptions.SetBitmapScalingMode(logo, BitmapScalingMode.HighQuality);
            try
            {
                string file = System.IO.Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "assets", "normalized", "studio", "splash.png");
                logo.Source = EmbeddedRuntime.LoadBitmap(file, "assets.normalized.studio.splash.png", 1760);
            }
            catch { logo.Source = null; }

            if (logo.Source != null)
            {
                stage.Children.Add(logo);
            }
            else
            {
                stage.Children.Add(new TextBlock
                {
                    Text = "博道电商平台",
                    FontSize = 30,
                    Foreground = new SolidColorBrush(Color.FromRgb(0x9C, 0x64, 0x44)),
                    HorizontalAlignment = HorizontalAlignment.Center,
                    VerticalAlignment = VerticalAlignment.Center
                });
            }

            var sweepMove = new TranslateTransform(-SweepWidth, 0);
            var trackHost = new Grid
            {
                Width = TrackWidth,
                Height = TrackHeight,
                ClipToBounds = true,
                HorizontalAlignment = HorizontalAlignment.Center,
                VerticalAlignment = VerticalAlignment.Center,
                Margin = new Thickness(0, 6, 0, 12)
            };
            trackHost.Children.Add(new Border
            {
                Height = TrackHeight,
                CornerRadius = new CornerRadius(TrackHeight / 2),
                Background = new SolidColorBrush(Color.FromRgb(0xEA, 0xDD, 0xCB))
            });
            trackHost.Children.Add(new Border
            {
                Width = SweepWidth,
                Height = TrackHeight,
                CornerRadius = new CornerRadius(TrackHeight / 2),
                HorizontalAlignment = HorizontalAlignment.Left,
                RenderTransform = sweepMove,
                Background = SweepBrush()
            });

            var caption = new TextBlock
            {
                Text = "正在载入工作台…",
                FontSize = 12,
                Foreground = new SolidColorBrush(Color.FromRgb(0x8B, 0x80, 0x77)),
                HorizontalAlignment = HorizontalAlignment.Center,
                Margin = new Thickness(0, 0, 0, 30)
            };

            var root = new Grid
            {
                Background = Ui.Card,
                Opacity = 0
            };
            root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
            root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            Grid.SetRow(stage, 0);
            Grid.SetRow(trackHost, 1);
            Grid.SetRow(caption, 2);
            root.Children.Add(stage);
            root.Children.Add(trackHost);
            root.Children.Add(caption);

            safetyTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(SafetyCloseMs) };
            safetyTimer.Tick += delegate
            {
                safetyTimer.Stop();
                ForceClose();
            };

            closeTimer = new DispatcherTimer();
            closeTimer.Tick += delegate
            {
                closeTimer.Stop();
                FadeOut();
            };

            window = new Window
            {
                Title = "博道电商平台",
                Width = width,
                Height = height,
                WindowStyle = WindowStyle.SingleBorderWindow,
                ResizeMode = ResizeMode.NoResize,
                Background = Brushes.White,
                ShowInTaskbar = true,
                // 启动画面只是等待反馈：不激活、不抢焦点，免得桌宠失焦后右键菜单失灵。
                ShowActivated = false,
                WindowStartupLocation = WindowStartupLocation.CenterScreen,
                Content = root
            };

            window.Loaded += delegate { PlayIntro(root, sweepMove); };
            window.Closed += delegate
            {
                try { safetyTimer.Stop(); } catch { }
                try { closeTimer.Stop(); } catch { }
                owner.ForgetStudioSplash(this);
            };
        }

        internal void Show()
        {
            window.Show();
            safetyTimer.Start();
        }

        internal void CloseAfter(int delayMs)
        {
            if (closing) return;
            int elapsed = Environment.TickCount - shownAt;
            if (elapsed < 0) elapsed = 0;
            int wait = delayMs < 0 ? 0 : delayMs;
            if (elapsed + wait < MinimumVisibleMs) wait = MinimumVisibleMs - elapsed;
            if (wait <= 0) { FadeOut(); return; }
            closeTimer.Interval = TimeSpan.FromMilliseconds(wait);
            closeTimer.Start();
        }

        // 画面本身不动：只有整体淡入和底部那条进度光带。
        void PlayIntro(Grid root, TranslateTransform sweepMove)
        {
            var fadeIn = new DoubleAnimation(0, 1, TimeSpan.FromMilliseconds(260))
            {
                EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut }
            };
            Timeline.SetDesiredFrameRate(fadeIn, 30);
            root.BeginAnimation(UIElement.OpacityProperty, fadeIn);

            var sweepRun = new DoubleAnimation(-SweepWidth, TrackWidth, TimeSpan.FromMilliseconds(1500))
            {
                RepeatBehavior = RepeatBehavior.Forever
            };
            Timeline.SetDesiredFrameRate(sweepRun, 30);
            sweepMove.BeginAnimation(TranslateTransform.XProperty, sweepRun);
        }

        void FadeOut()
        {
            if (closing) return;
            closing = true;
            var fadeOut = new DoubleAnimation(window.Opacity, 0, TimeSpan.FromMilliseconds(160))
            {
                EasingFunction = new CubicEase { EasingMode = EasingMode.EaseIn }
            };
            Timeline.SetDesiredFrameRate(fadeOut, 30);
            fadeOut.Completed += delegate { ForceClose(); };
            window.BeginAnimation(UIElement.OpacityProperty, fadeOut);
        }

        void ForceClose()
        {
            try { safetyTimer.Stop(); } catch { }
            try { closeTimer.Stop(); } catch { }
            try { window.Close(); } catch { }
        }

        static Brush SweepBrush()
        {
            Color core = Color.FromRgb(0xC0, 0x8A, 0x5C);
            var brush = new LinearGradientBrush
            {
                StartPoint = new Point(0, 0.5),
                EndPoint = new Point(1, 0.5)
            };
            brush.GradientStops.Add(new GradientStop(Color.FromArgb(0, core.R, core.G, core.B), 0));
            brush.GradientStops.Add(new GradientStop(Color.FromArgb(235, core.R, core.G, core.B), 0.5));
            brush.GradientStops.Add(new GradientStop(Color.FromArgb(0, core.R, core.G, core.B), 1));
            return brush;
        }
    }
}
